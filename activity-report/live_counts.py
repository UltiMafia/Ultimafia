"""Collect one live presence sample per minute for the activity report.

Reads the site's existing Redis presence set (`onlineUsers`) and game keys, and
stores the result in the report's own SQLite database. It never writes to the
site's Redis or MongoDB.

The site records a heartbeat for each signed-in browser every 30 seconds and
expires the entry after 60 seconds (`data/constants.js`, `userOnlineTTL`), so a
sample of the sorted set is the site's own view of who is online.
"""

import json
import os
import sqlite3
import time
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

import redis

DB = Path(os.environ.get("ACTIVITY_DB", "/data/live-counts.db"))
REDIS_URL = os.environ.get("REDIS_URL") or "redis://redis:6379"
ONLINE_TTL_SECONDS = int(os.environ.get("ACTIVITY_ONLINE_TTL_SECONDS", "60"))
HISTORY_DAYS = int(os.environ.get("ACTIVITY_HISTORY_DAYS", "28"))
PRESENCE_HOUR_DAYS = int(os.environ.get("ACTIVITY_PRESENCE_HOUR_DAYS", "120"))
PRESENCE_DAY_DAYS = int(os.environ.get("ACTIVITY_PRESENCE_DAY_DAYS", "800"))
GAMES_KEY = "games"
# Tutorial bot IDs are generated as tutbot-<role>-<id> in
# Games/core/tutorial/TutorialController.js. They never heartbeat.
BOT_PREFIX = "tutbot-"


def connect():
    return redis.Redis.from_url(
        REDIS_URL,
        socket_timeout=5,
        socket_connect_timeout=5,
        decode_responses=True,
    )


def init(db):
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("PRAGMA synchronous=NORMAL")
    db.execute(
        "CREATE TABLE IF NOT EXISTS snapshots ("
        "minute INTEGER PRIMARY KEY, sampled_at INTEGER NOT NULL, "
        "online INTEGER NOT NULL, in_game INTEGER NOT NULL, "
        "in_lobby INTEGER NOT NULL, open_games INTEGER NOT NULL, "
        "active_games INTEGER NOT NULL)"
    )
    columns = {row[1] for row in db.execute("PRAGMA table_info(snapshots)")}
    for column in (
        "in_game_online",
        "in_lobby_online",
        "in_game_offline",
        "in_lobby_offline",
    ):
        if column not in columns:
            db.execute(f"ALTER TABLE snapshots ADD COLUMN {column} INTEGER")
    db.execute(
        "CREATE TABLE IF NOT EXISTS presence_hour ("
        "hour INTEGER NOT NULL, user TEXT NOT NULL, PRIMARY KEY (hour, user))"
    )
    db.execute(
        "CREATE TABLE IF NOT EXISTS presence_day ("
        "day INTEGER NOT NULL, user TEXT NOT NULL, PRIMARY KEY (day, user))"
    )
    db.execute(
        "CREATE TABLE IF NOT EXISTS peak ("
        "id INTEGER PRIMARY KEY, sampled_at INTEGER NOT NULL, online INTEGER NOT NULL)"
    )
    db.execute("CREATE INDEX IF NOT EXISTS snapshots_minute ON snapshots (minute)")


def fetch_presence(client, now_ms):
    """Return the site's current presence view from Redis.

    Online is the heartbeat set. Tutorial games and tutorial bots are excluded.
    The online and offline seated counts split real players by whether they also
    have a recent heartbeat, so an offline seat stays visible. A user seated in
    more than one game is counted once.
    """
    cutoff = now_ms - ONLINE_TTL_SECONDS * 1000
    online = set(client.zrangebyscore("onlineUsers", f"({cutoff}", "+inf"))

    in_game_all = set()
    in_lobby_all = set()
    in_game_human = set()
    in_lobby_human = set()
    open_games = 0
    active_games = 0

    game_ids = sorted(client.smembers(GAMES_KEY))
    if game_ids:
        pipe = client.pipeline(transaction=False)
        for game_id in game_ids:
            pipe.get(f"game:{game_id}:status")
            pipe.get(f"game:{game_id}:settings")
            pipe.smembers(f"game:{game_id}:players")
        replies = pipe.execute()

        for index in range(0, len(replies), 3):
            status = replies[index]
            try:
                settings = json.loads(replies[index + 1] or "{}")
            except (TypeError, ValueError):
                settings = {}
            if not isinstance(settings, dict) or settings.get("tutorial"):
                continue
            players = set(replies[index + 2] or [])
            humans = {
                player for player in players if not player.startswith(BOT_PREFIX)
            }
            if status == "In Progress":
                active_games += 1
                in_game_all.update(players)
                in_game_human.update(humans)
            elif status == "Open":
                open_games += 1
                in_lobby_all.update(players)
                in_lobby_human.update(humans)

    return {
        "online": len(online),
        "in_game": len(in_game_all),
        "in_lobby": len(in_lobby_all),
        "in_game_online": len(in_game_human & online),
        "in_lobby_online": len(in_lobby_human & online),
        "in_game_offline": len(in_game_human - online),
        "in_lobby_offline": len(in_lobby_human - online),
        "open_games": open_games,
        "active_games": active_games,
        "users": list(online),
    }


def collect(client=None):
    client = client or connect()
    now = int(time.time())
    now_ms = now * 1000
    presence = fetch_presence(client, now_ms)

    minute = now // 60 * 60
    hour = now // 3600 * 3600
    day = now // 86400 * 86400

    DB.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(DB, timeout=10)) as db, db:
        init(db)
        db.execute(
            "INSERT INTO snapshots (minute, sampled_at, online, in_game, in_lobby, "
            "open_games, active_games, in_game_online, in_lobby_online, "
            "in_game_offline, in_lobby_offline) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
            "ON CONFLICT(minute) DO UPDATE SET sampled_at=excluded.sampled_at, "
            "online=excluded.online, in_game=excluded.in_game, "
            "in_lobby=excluded.in_lobby, open_games=excluded.open_games, "
            "active_games=excluded.active_games, "
            "in_game_online=excluded.in_game_online, "
            "in_lobby_online=excluded.in_lobby_online, "
            "in_game_offline=excluded.in_game_offline, "
            "in_lobby_offline=excluded.in_lobby_offline "
            "WHERE excluded.sampled_at >= snapshots.sampled_at",
            (
                minute,
                now,
                presence["online"],
                presence["in_game"],
                presence["in_lobby"],
                presence["open_games"],
                presence["active_games"],
                presence["in_game_online"],
                presence["in_lobby_online"],
                presence["in_game_offline"],
                presence["in_lobby_offline"],
            ),
        )
        if presence["users"]:
            db.executemany(
                "INSERT OR IGNORE INTO presence_hour (hour, user) VALUES (?, ?)",
                [(hour, user) for user in presence["users"]],
            )
            db.executemany(
                "INSERT OR IGNORE INTO presence_day (day, user) VALUES (?, ?)",
                [(day, user) for user in presence["users"]],
            )
        db.execute(
            "INSERT INTO peak (id, sampled_at, online) VALUES (1, ?, ?) "
            "ON CONFLICT(id) DO UPDATE SET sampled_at=excluded.sampled_at, "
            "online=excluded.online WHERE excluded.online > peak.online",
            (now, presence["online"]),
        )
        prune(db, now)

    return presence


def prune(db, now):
    """Keep the sample and presence tables bounded. Runs every sample, cheaply."""
    if now % 3600 > 60:
        return
    db.execute(
        "DELETE FROM snapshots WHERE minute < ?",
        (now - HISTORY_DAYS * 86400,),
    )
    db.execute(
        "DELETE FROM presence_hour WHERE hour < ?",
        (now - PRESENCE_HOUR_DAYS * 86400,),
    )
    db.execute(
        "DELETE FROM presence_day WHERE day < ?",
        (now - PRESENCE_DAY_DAYS * 86400,),
    )


def _read(sql, params):
    if not DB.is_file():
        return []
    with closing(
        sqlite3.connect(f"file:{DB}?mode=ro", uri=True, timeout=5)
    ) as db:
        return db.execute(sql, params).fetchall()


def history(now, days=7):
    """Presence samples as (time, online, in_game, in_lobby, open_games,
    active_games, in_game_online, in_lobby_online, in_game_offline,
    in_lobby_offline).

    The first six fields are raw totals. The last four exclude tutorial bots and
    split seated players by whether they also heartbeat. They are None for
    samples written before they were recorded.
    """
    end = int(now.timestamp())
    start = end // 3600 * 3600 - days * 86400
    rows = _read(
        "SELECT minute, online, in_game, in_lobby, open_games, active_games, "
        "in_game_online, in_lobby_online, in_game_offline, in_lobby_offline "
        "FROM snapshots WHERE minute BETWEEN ? AND ? ORDER BY minute",
        (start, end),
    )
    return [
        (
            datetime.fromtimestamp(minute, timezone.utc),
            online,
            in_game,
            in_lobby,
            open_games,
            active_games,
            in_game_online,
            in_lobby_online,
            in_game_offline,
            in_lobby_offline,
        )
        for minute, online, in_game, in_lobby, open_games, active_games, in_game_online, in_lobby_online, in_game_offline, in_lobby_offline in rows
    ]


def peak(now):
    rows = _read(
        "SELECT sampled_at, online FROM peak WHERE id = 1 AND sampled_at <= ?",
        (int(now.timestamp()),),
    )
    if not rows:
        return None
    sampled_at, online = rows[0]
    return datetime.fromtimestamp(sampled_at, timezone.utc), online


def hourly_active(now, days=7):
    """Distinct accounts seen in each clock hour, from the per-hour presence table."""
    end = int(now.timestamp())
    start = end // 3600 * 3600 - days * 86400
    rows = _read(
        "SELECT hour, COUNT(*) FROM presence_hour "
        "WHERE hour >= ? AND hour <= ? GROUP BY hour ORDER BY hour",
        (start, end),
    )
    return [
        (datetime.fromtimestamp(hour, timezone.utc), count)
        for hour, count in rows
    ]


def rolling_dau(now):
    """Trailing 24 hour distinct accounts at each hour, from presence_hour.

    Returns an empty list until a full day of samples exists, so the chart never
    draws a partial window as though it were a full one.
    """
    if not DB.is_file():
        return []
    end = int(now.timestamp()) // 3600 * 3600
    with closing(
        sqlite3.connect(f"file:{DB}?mode=ro", uri=True, timeout=5)
    ) as db:
        first = db.execute("SELECT MIN(hour) FROM presence_hour").fetchone()[0]
        if first is None:
            return []
        first_point = max(first + 86400, end - 7 * 86400)
        points = list(range(first_point, end + 1, 3600))
        return [
            (
                datetime.fromtimestamp(hour, timezone.utc),
                db.execute(
                    "SELECT COUNT(DISTINCT user) FROM presence_hour "
                    "WHERE hour > ? AND hour <= ?",
                    (hour - 86400, hour),
                ).fetchone()[0],
            )
            for hour in points
        ]


if __name__ == "__main__":
    print(collect())
