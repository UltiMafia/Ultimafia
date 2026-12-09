"""UltiMafia usage summary and charts, posted to a Discord webhook.

Reads the site's MongoDB read only and the report's own presence samples. It
never writes to the site database or Redis. Run by main.py inside the
activity-report service.

Preview without posting:
    python activity.py --dry /tmp/ultimafia-activity.png
"""

import io
import json
import os
import sys
import urllib.error
import urllib.request
import uuid
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from statistics import median

import matplotlib

matplotlib.use("Agg")
import matplotlib.dates as mdates  # noqa: E402
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.ticker import StrMethodFormatter  # noqa: E402
from pymongo import MongoClient  # noqa: E402

import live_counts  # noqa: E402

DAY = timedelta(days=1)
SERIES = ["#6aabff", "#ff8778", "#f5be62", "#56d6b0"]
SURFACE, INK, MUTED, GRID = "#171b23", "#f2f5fa", "#b8c3d4", "#303a49"


def mongo():
    host = os.environ.get("MONGO_URL") or "mongodb"
    database = os.environ.get("MONGO_DB") or "ultimafia"
    report_user = os.environ.get("ACTIVITY_MONGO_USER") or ""
    if report_user:
        user = report_user
        password = os.environ.get("ACTIVITY_MONGO_PW") or ""
    else:
        user = os.environ.get("MONGO_USER")
        password = os.environ.get("MONGO_PW")
    options = {"serverSelectionTimeoutMS": 5000, "connectTimeoutMS": 5000}
    if user:
        options.update(username=user, password=password, authSource="admin")
    if host.startswith("mongodb://") or host.startswith("mongodb+srv://"):
        client = MongoClient(host, **options)
    else:
        client = MongoClient(
            host=host,
            port=int(os.environ.get("MONGO_PORT", "27017")),
            **options,
        )
    return client[database]


def hour_of(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc).replace(
        minute=0, second=0, microsecond=0
    )


def day_of(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc).replace(
        hour=0, minute=0, second=0, microsecond=0
    )


def hour_series(start, end):
    hour = start.replace(minute=0, second=0, microsecond=0)
    hours = []
    while hour <= end:
        hours.append(hour)
        hour += timedelta(hours=1)
    return hours


def read_usage(db, now):
    """Read the site collections the report needs. Read only."""
    start = now - 7 * DAY
    start_ms = int(start.timestamp() * 1000)
    now_ms = int(now.timestamp() * 1000)
    day_ago = now_ms - 86400000
    # Match the seven calendar days the games chart draws.
    chart_start = now.replace(
        hour=0, minute=0, second=0, microsecond=0
    ) - timedelta(days=6)
    games_start_ms = int(chart_start.timestamp() * 1000)

    signup_ms = [
        doc["joined"]
        for doc in db.users.find(
            {"joined": {"$gte": start_ms, "$lte": now_ms}}, {"joined": 1}
        )
        if doc.get("joined")
    ]
    games = list(
        db.games.find(
            {"startTime": {"$gte": games_start_ms, "$lte": now_ms}},
            {"startTime": 1, "type": 1, "ranked": 1, "competitive": 1},
        )
    )

    return {
        "signup_ms": signup_ms,
        "games": games,
        # Metadata count: avoids a full users scan every 15 minutes.
        "total_accounts": db.users.estimated_document_count(),
        "new_24h": db.users.count_documents(
            {"joined": {"$gte": day_ago, "$lte": now_ms}, "deleted": {"$ne": True}}
        ),
        "games_24h": db.games.count_documents(
            {"startTime": {"$gte": day_ago, "$lte": now_ms}}
        ),
    }


def hourly_map(values_ms, start, end):
    hours = hour_series(start, end)
    counts = Counter()
    for ms in values_ms:
        if ms:
            counts[hour_of(ms)] += 1
    return {hour: counts.get(hour, 0) for hour in hours}


def daily_games(games, now):
    today = now.replace(hour=0, minute=0, second=0, microsecond=0)
    days = [today - timedelta(days=offset) for offset in range(6, -1, -1)]
    counts = {day: Counter() for day in days}
    types = Counter()
    for game in games:
        started = game.get("startTime")
        if not started:
            continue
        when = day_of(started)
        if when not in counts:
            continue
        if game.get("competitive"):
            counts[when]["competitive"] += 1
        elif game.get("ranked"):
            counts[when]["ranked"] += 1
        else:
            counts[when]["unranked"] += 1
        types[game.get("type") or "Unknown"] += 1
    return days, counts, types


def style(ax, title):
    ax.set_facecolor(SURFACE)
    ax.set_title(title, color=INK, loc="left", fontsize=13, fontweight="bold", pad=10)
    ax.tick_params(colors=MUTED, labelsize=10, length=0, pad=6)
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        ax.spines[side].set_color(GRID)
    ax.grid(axis="y", color=GRID, linewidth=0.8)
    ax.set_axisbelow(True)


def style_time_axis(ax, start, end):
    locator = mdates.AutoDateLocator(tz=timezone.utc, minticks=3, maxticks=5)
    formatter = mdates.ConciseDateFormatter(
        locator, tz=timezone.utc, show_offset=False
    )
    formatter.formats[2:5] = ["%b %d", "%I %p", "%I:%M %p"]
    formatter.zero_formats[2:5] = ["%b %d", "%b %d", "%I %p"]
    ax.xaxis.set_major_locator(locator)
    ax.xaxis.set_major_formatter(formatter)
    ax.set_xlim(start, end)
    ax.set_ylim(bottom=0)


def no_data(ax, text):
    ax.set_xticks([])
    ax.set_yticks([])
    ax.text(
        0.5,
        0.5,
        text,
        transform=ax.transAxes,
        ha="center",
        va="center",
        color=MUTED,
        fontsize=11,
    )


def chart_figure(rows, height, title):
    fig, axes = plt.subplots(
        rows, 1, figsize=(8, height), facecolor=SURFACE, layout="constrained"
    )
    fig.get_layout_engine().set(w_pad=0.15, h_pad=0.12, hspace=0.1)
    fig.suptitle(title, color=INK, fontsize=16, fontweight="bold")
    return fig, axes


def render_png(fig):
    out = io.BytesIO()
    fig.savefig(out, format="png", dpi=150, facecolor=SURFACE)
    plt.close(fig)
    return out.getvalue()


def resample(samples, minutes):
    """Keep the last sample in each N-minute bucket, so long windows stay legible."""
    bucket = {}
    for sample in samples:
        when = sample[0]
        key = when.replace(
            minute=when.minute // minutes * minutes, second=0, microsecond=0
        )
        bucket[key] = sample
    return [bucket[key] for key in sorted(bucket)]


def resample_average(samples, minutes, field):
    """Average one numeric field per N-minute bucket."""
    bucket = defaultdict(list)
    for sample in samples:
        when = sample[0]
        key = when.replace(
            minute=when.minute // minutes * minutes, second=0, microsecond=0
        )
        bucket[key].append(sample[field])
    keys = sorted(bucket)
    return keys, [sum(bucket[key]) / len(bucket[key]) for key in keys]


def concurrency_chart(now, samples):
    fig, (online_ax, games_ax) = chart_figure(2, 5.5, "Concurrent players (UTC)")
    style(online_ax, "Online and seated accounts")
    style(games_ax, "Games · 15-minute average")

    if samples:
        plot_samples = resample(samples, 5)
        times = [sample[0] for sample in plot_samples]
        online = [sample[1] for sample in plot_samples]
        in_game = [
            float("nan") if sample[6] is None else sample[6]
            for sample in plot_samples
        ]
        in_game_offline = [
            float("nan") if sample[8] is None else sample[8]
            for sample in plot_samples
        ]
        game_times, open_games = resample_average(samples, 15, 4)
        _, active_games = resample_average(samples, 15, 5)
        start = max(times[0], now - 7 * DAY)

        online_ax.fill_between(times, online, color=SERIES[0], alpha=0.16)
        online_ax.plot(
            times,
            online,
            color=SERIES[0],
            linewidth=1.4,
            marker=".",
            markersize=2,
            label="Online",
        )
        online_ax.plot(
            times,
            in_game,
            color=SERIES[1],
            linewidth=1.3,
            marker=".",
            markersize=2,
            label="In game · online",
        )
        online_ax.plot(
            times,
            in_game_offline,
            color=SERIES[2],
            linewidth=1.1,
            linestyle="--",
            label="In game · offline",
        )
        online_ax.margins(y=0.22)
        online_ax.legend(
            loc="upper left",
            ncols=3,
            facecolor=SURFACE,
            edgecolor="none",
            framealpha=1,
            labelcolor=INK,
            fontsize=9,
        )

        games_ax.plot(
            game_times,
            open_games,
            color=SERIES[2],
            linewidth=1.2,
            label="Open lobbies",
        )
        games_ax.plot(
            game_times,
            active_games,
            color=SERIES[3],
            linewidth=1.3,
            label="In progress",
        )
        games_ax.margins(y=0.25)
        games_ax.legend(
            loc="upper left",
            ncols=2,
            facecolor=SURFACE,
            edgecolor="none",
            framealpha=1,
            labelcolor=INK,
            fontsize=10,
        )

        for ax in (online_ax, games_ax):
            style_time_axis(ax, start, now + timedelta(minutes=30))
    else:
        no_data(online_ax, "Collecting presence samples")
        no_data(games_ax, "Collecting presence samples")

    return render_png(fig)


def activity_chart(now, dau, hourly_hours, active, signups):
    fig, (dau_ax, hourly_ax) = chart_figure(2, 5.5, "Player activity (UTC)")
    style(dau_ax, "DAU · trailing 24 hours")

    if dau:
        times = [point[0] for point in dau]
        counts = [point[1] for point in dau]
        dau_ax.plot(times, counts, color=SERIES[3], linewidth=1.8)
        dau_ax.scatter(times[-1], counts[-1], color=SERIES[3], s=24, zorder=3)
        dau_ax.annotate(
            f"{counts[-1]:,}",
            (times[-1], counts[-1]),
            xytext=(7, 0),
            textcoords="offset points",
            va="center",
            color=INK,
            fontsize=10,
        )
        padding = max(timedelta(minutes=30), (now - times[0]) * 0.015)
        style_time_axis(dau_ax, times[0] - padding, now + 4 * padding)
        low, high = min(counts), max(counts)
        count_padding = max(5, (high - low) * 0.1)
        dau_ax.set_ylim(max(0, low - count_padding), high + count_padding)
        dau_ax.yaxis.set_major_formatter(StrMethodFormatter("{x:,.0f}"))
        dau_ax.set_ylabel("Accounts", color=MUTED, fontsize=10)
    else:
        no_data(dau_ax, "Needs 24 hours of samples")

    style(hourly_ax, "Active accounts and signups by hour")
    if hourly_hours:
        width = timedelta(minutes=22)
        hourly_ax.bar(
            hourly_hours,
            active,
            align="edge",
            width=width,
            color=SERIES[0],
            label="Active accounts",
        )
        hourly_ax.bar(
            [hour + width for hour in hourly_hours],
            signups,
            align="edge",
            width=width,
            color=SERIES[2],
            label="New accounts",
        )
        hourly_ax.margins(y=0.2)
        hourly_ax.legend(
            loc="upper left",
            ncols=2,
            facecolor=SURFACE,
            edgecolor="none",
            framealpha=1,
            labelcolor=INK,
            fontsize=10,
        )
        style_time_axis(
            hourly_ax, hourly_hours[0], hourly_hours[-1] + timedelta(hours=1)
        )
    else:
        no_data(hourly_ax, "Collecting presence samples")

    return render_png(fig)


def games_chart(days, daily, types):
    fig, (day_ax, type_ax) = chart_figure(2, 5.5, "Games (UTC)")
    style(day_ax, "Games started by day")
    labels = [day.strftime("%b %d").replace(" 0", " ") for day in days]

    bottom = [0] * len(days)
    for name, key, colour in (
        ("Competitive", "competitive", SERIES[2]),
        ("Ranked", "ranked", SERIES[1]),
        ("Unranked", "unranked", SERIES[0]),
    ):
        amounts = [daily[day][key] for day in days]
        day_ax.bar(labels, amounts, bottom=bottom, color=colour, label=name)
        bottom = [previous + amount for previous, amount in zip(bottom, amounts)]

    day_ax.set_ylim(bottom=0, top=max(1, max(bottom) * 1.3))
    day_ax.yaxis.set_major_formatter(StrMethodFormatter("{x:,.0f}"))
    day_ax.legend(
        loc="upper left",
        ncols=3,
        facecolor=SURFACE,
        edgecolor="none",
        framealpha=1,
        labelcolor=INK,
        fontsize=10,
    )

    style(type_ax, "Top game types")
    type_ax.grid(axis="x", color=GRID, linewidth=0.8)
    type_ax.grid(axis="y", visible=False)
    top = types.most_common(8)
    if top:
        names = [name for name, _ in reversed(top)]
        values = [count for _, count in reversed(top)]
        type_ax.barh(names, values, color=SERIES[0])
        type_ax.xaxis.set_major_formatter(StrMethodFormatter("{x:,.0f}"))
    else:
        no_data(type_ax, "No games in the last 7 days")

    return render_png(fig)


def same_hour_baseline(samples, hour, minimum_days):
    first_hour = hour - timedelta(days=live_counts.HISTORY_DAYS)
    hourly_counts = defaultdict(list)
    for sampled, online in samples:
        if first_hour <= sampled < hour and sampled.hour == hour.hour:
            hourly_counts[sampled.date()].append(online)

    # Don't let a short or incomplete hour stand in for a full hour.
    daily_averages = {
        date: sum(counts) / len(counts)
        for date, counts in hourly_counts.items()
        if len(counts) >= 45
    }
    if len(daily_averages) < minimum_days:
        return None

    same_weekday = [
        average
        for date, average in daily_averages.items()
        if date.weekday() == hour.weekday()
    ]
    if len(same_weekday) >= 3:
        usual = round(median(same_weekday))
        history = f"{len(same_weekday)} prior {hour:%A}s"
    else:
        usual = round(median(daily_averages.values()))
        days = len(daily_averages)
        history = f"{days} prior {'day' if days == 1 else 'days'}"
    return usual, history


def usual_online(now, samples):
    hour = now.replace(minute=0, second=0, microsecond=0)
    hour_number = hour.strftime("%I").lstrip("0")
    hour_label = f"{hour_number}:00–{hour_number}:59 {hour:%p} UTC"

    measured = [(sample[0], sample[1]) for sample in samples]
    baseline = same_hour_baseline(measured, hour, minimum_days=3)
    name = "Compared with usual · live samples"
    if baseline is None:
        return {
            "name": name,
            "value": f"No earlier data for {hour_label}.",
            "inline": False,
        }

    usual, history = baseline
    current = samples[-1][1] if samples else 0
    difference = current - usual
    if difference > 0:
        comparison = f"{difference} above"
    elif difference < 0:
        comparison = f"{-difference} below"
    else:
        comparison = "at usual"
    return {
        "name": name,
        "value": (
            f"**{current:,}** vs **{usual:,}** usual ({comparison})\n"
            f"{hour_label} · {history}"
        ),
        "inline": False,
    }


def activity_payload(now, usage, samples, dau, peak):
    fresh = bool(samples) and now - samples[-1][0] <= timedelta(minutes=5)
    online_now = samples[-1][1] if fresh else None
    seated_online_now = (
        (samples[-1][6] or 0) + (samples[-1][7] or 0) if fresh else None
    )
    seated_offline_now = (
        (samples[-1][8] or 0) + (samples[-1][9] or 0) if fresh else None
    )
    active_games_now = samples[-1][5] if fresh else None
    dau_now = dau[-1][1] if dau else None

    fields = [
        {
            "name": "Online now · live",
            "value": f"**{online_now:,}**" if online_now is not None else "Unavailable",
            "inline": True,
        },
        {
            "name": "Seated now · online / offline",
            "value": (
                f"**{seated_online_now:,}** / **{seated_offline_now:,}**"
                if seated_online_now is not None
                and seated_offline_now is not None
                else "Unavailable"
            ),
            "inline": True,
        },
        {
            "name": "DAU · trailing 24 hours",
            "value": f"**{dau_now:,}**" if dau_now is not None else "Collecting",
            "inline": True,
        },
    ]

    if peak:
        sampled_at, online = peak
        peak_label = f"**{online:,}** · <t:{int(sampled_at.timestamp())}:f>"
    else:
        peak_label = "Collecting"
    fields.append(
        {"name": "Peak online since sampling started", "value": peak_label, "inline": False}
    )

    if fresh:
        fields.append(usual_online(now, samples))

    if active_games_now is None:
        games_value = f"**{usage['games_24h']:,}** started in 24h"
    else:
        games_value = (
            f"**{usage['games_24h']:,}** started in 24h · "
            f"**{active_games_now:,}** in progress now"
        )

    fields.extend(
        [
            {
                "name": "Accounts",
                "value": (
                    f"**{usage['total_accounts']:,}** total · "
                    f"**{usage['new_24h']:,}** new in 24h"
                ),
                "inline": False,
            },
            {
                "name": "Games",
                "value": games_value,
                "inline": False,
            },
        ]
    )

    embed = {
        "title": "UltiMafia player activity",
        "color": int(SERIES[0][1:], 16),
        "fields": fields,
        "image": {"url": "attachment://concurrency.png"},
        "footer": {
            "text": (
                "Presence is sampled once a minute from the site's online-user set. "
                "Seated counts exclude tutorial bots and split online and offline "
                "seats. Offline seats are real players without a recent heartbeat. "
                "Game counts include bot games. DAU is exact from sampling start; "
                "earlier hours are not reconstructed."
            )
        },
        "timestamp": now.isoformat(),
    }

    return {
        "embeds": [
            embed,
            {
                "title": "Active accounts",
                "color": int(SERIES[3][1:], 16),
                "image": {"url": "attachment://activity.png"},
            },
            {
                "title": "Games",
                "color": int(SERIES[2][1:], 16),
                "image": {"url": "attachment://games.png"},
            },
        ],
        "attachments": [
            {
                "id": 0,
                "filename": "concurrency.png",
                "description": "Online accounts and games, sampled once a minute",
            },
            {
                "id": 1,
                "filename": "activity.png",
                "description": "Trailing 24 hour DAU, hourly active accounts and signups",
            },
            {
                "id": 2,
                "filename": "games.png",
                "description": "Games started per day by type and top game types",
            },
        ],
        "allowed_mentions": {"parse": []},
    }


def draw(now):
    usage = read_usage(mongo(), now)
    samples = live_counts.history(now, 7)
    dau = live_counts.rolling_dau(now)
    hourly = live_counts.hourly_active(now, 7)
    peak = live_counts.peak(now)

    if hourly:
        first_hour = hourly[0][0]
        hours = hour_series(first_hour, now)
        active_map = dict(hourly)
        signup_map = hourly_map(usage["signup_ms"], first_hour, now)
        active = [active_map.get(hour, 0) for hour in hours]
        signups = [signup_map.get(hour, 0) for hour in hours]
    else:
        hours, active, signups = [], [], []

    days, daily, types = daily_games(usage["games"], now)

    images = {
        "concurrency.png": concurrency_chart(now, samples),
        "activity.png": activity_chart(now, dau, hours, active, signups),
        "games.png": games_chart(days, daily, types),
    }
    return images, activity_payload(now, usage, samples, dau, peak)


def post(images, payload):
    url = (os.environ.get("ACTIVITY_DISCORD_WEBHOOK") or "").strip()
    if not url:
        raise RuntimeError("ACTIVITY_DISCORD_WEBHOOK is not set")

    boundary = uuid.uuid4().hex
    parts = [
        (
            f"--{boundary}\r\nContent-Disposition: form-data; "
            'name="payload_json"\r\nContent-Type: application/json\r\n\r\n'
        ).encode(),
        json.dumps(payload).encode(),
    ]
    for attachment in payload["attachments"]:
        index, filename = attachment["id"], attachment["filename"]
        parts.append(
            (
                f"\r\n--{boundary}\r\nContent-Disposition: form-data; "
                f'name="files[{index}]"; filename="{filename}"\r\n'
                "Content-Type: image/png\r\n\r\n"
            ).encode()
        )
        parts.append(images[filename])
    parts.append(f"\r\n--{boundary}--\r\n".encode())

    request = urllib.request.Request(
        url,
        data=b"".join(parts),
        method="POST",
        headers={
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "User-Agent": "ultimafia-activity/1",
        },
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        print(
            f"{datetime.now(timezone.utc):%Y-%m-%d %I:%M %p} UTC "
            f"UltiMafia player activity posted, HTTP {response.status}",
            flush=True,
        )


def run(now=None, dry=False):
    now = now or datetime.now(timezone.utc)
    images, payload = draw(now)
    if not dry:
        post(images, payload)
    return images, payload


if __name__ == "__main__":
    now = datetime.now(timezone.utc)
    if len(sys.argv) > 2 and sys.argv[1] == "--dry":
        output = Path(sys.argv[2])
        images, payload = run(now, dry=True)
        for filename, png in images.items():
            path = (
                output
                if filename == "concurrency.png"
                else output.with_stem(f"{output.stem}-{Path(filename).stem}")
            )
            path.write_bytes(png)
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        try:
            run(now)
        except urllib.error.HTTPError as error:
            print(f"Discord rejected the report: HTTP {error.code}", file=sys.stderr)
            sys.exit(1)
