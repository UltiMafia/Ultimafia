# UltiMafia activity report

Posts a player usage summary and charts to a Discord webhook every 15 minutes.
It reports usage only. There is no sales or payment data.

The service runs beside the site in the production compose stack. It reads the
site's MongoDB and Redis and keeps its own SQLite presence samples in a named
volume. It never writes to either site datastore.

## What it reports

- **Online now.** Accounts in the site's `onlineUsers` Redis sorted set. The
  site writes a heartbeat every 30 seconds and expires entries after 60 seconds
  (`data/constants.js`, `userOnlineTTL`).
- **Seated now.** Players in `Open` lobbies or `In Progress` games, excluding
  tutorial games and tutorial bots. The report splits them into online seats
  (recent heartbeat) and offline seats (no recent heartbeat), so an offline seat
  stays visible.
- **DAU.** Distinct accounts seen in the trailing 24 hours, from the per-hour
  presence table.
- **Peak online.** Highest sample since sampling started.
- **Compared with usual.** Current online count against the median for the same
  UTC hour, once three earlier days each have at least 45 samples for that hour.
- **Accounts.** Total accounts and signups in the last 24 hours from
  `User.joined`.
- **Games.** Games started in the last 24 hours, games in progress now, games
  per day split into competitive, ranked and unranked, and top game types, all
  from `Game.startTime`, `Game.ranked` and `Game.competitive`. Live game counts
  exclude tutorials. The daily chart and 24 hour count use saved games, which
  exclude tutorials.

## Limits

- DAU is exact only from the first sample. There are no historical session
  records to reconstruct earlier days from, so the chart says
  "Needs 24 hours of samples" until a full window exists.
- Tutorial games and their bots are excluded from seated and live game counts.
  Offline seats are real players without a recent heartbeat and are shown
  separately.
- Tutorial bots are identified by the `tutbot-` prefix. Bot seats created
  through a dev account are treated as players.
- The "usual" comparison needs three prior days of samples before it appears.
- Presence is stored as anonymous user ids, not names.

## Files

- `live_counts.py` samples Redis once a minute and owns the SQLite schema.
- `activity.py` reads MongoDB and the samples, renders the charts and posts.
- `main.py` runs the sampler and the reporter on their own schedules.
- `/data/live-counts.db` holds `snapshots`, `presence_hour`, `presence_day` and
  `peak`. Samples are kept for 28 days, hourly presence for 120 days and daily
  presence for 800 days.

## Setup

1. Add the webhook to `.env` on the host:

   ```
   ACTIVITY_DISCORD_WEBHOOK=https://discord.com/api/webhooks/...
   ```

2. Create a read-only Mongo user. Use the admin credentials from `MONGO_USER`
   and `MONGO_PW` in `.env`, and match the database to `MONGO_DB`:

   ```
   docker exec -it mongodb mongosh \
     --authenticationDatabase admin -u <admin user> -p <admin password> \
     --eval 'db.getSiblingDB("admin").createUser({
       user: "activityreport",
       pwd: "<password>",
       roles: [{ role: "read", db: "ultimafia" }]
     })'
   ```

   Then set `ACTIVITY_MONGO_USER=activityreport` and
   `ACTIVITY_MONGO_PW=<password>` in `.env`. Without those the service falls
   back to `MONGO_USER` and `MONGO_PW`, which works but gives the reporter more
   access than it needs.

3. Build and start only the reporter:

   ```
   docker compose -f docker-compose-core.yml -f docker-compose-prod.yml \
     up -d --build activity-report
   ```

4. Follow the log. The first report posts immediately, then every 15 minutes on
   the quarter hour:

   ```
   docker compose -f docker-compose-core.yml -f docker-compose-prod.yml \
     logs -f --tail=50 activity-report
   ```

Without `ACTIVITY_DISCORD_WEBHOOK` the service logs
`ACTIVITY_DISCORD_WEBHOOK is not set; sampling only` and keeps collecting
samples without posting.

After changing code under `activity-report/`, rebuild the image:

```
docker compose -f docker-compose-core.yml -f docker-compose-prod.yml \
  up -d --build activity-report
```

## Preview without posting

The dry run renders the same PNGs and prints the Discord payload:

```
docker compose -f docker-compose-core.yml -f docker-compose-prod.yml \
  exec activity-report python activity.py --dry /tmp/ultimafia-activity.png
```

This writes `/tmp/ultimafia-activity.png`, `-activity.png` and `-games.png`
inside the container. Copy them out with `docker cp` to inspect them.

## Verification

- `docker compose ... ps activity-report` shows the service running.
- The log contains a sample error only when Redis is unreachable, and a report
  error only when MongoDB, matplotlib or Discord fails.
- The first message should show online now, seated now, accounts and games.
  DAU and the usual comparison appear after the sampler has history.
- `sqlite3` inside the container can confirm samples accumulate:

  ```
  docker compose ... exec activity-report \
    python -c "import sqlite3; print(sqlite3.connect('/data/live-counts.db').execute('select count(*) from snapshots').fetchone())"
  ```

## Rollback

Stop and remove the service. The named volume is separate, so the site is
unaffected:

```
docker compose -f docker-compose-core.yml -f docker-compose-prod.yml \
  rm -sf activity-report
```

Remove the volume only if the samples are no longer wanted:

```
docker volume ls | grep activity-report
docker volume rm <the name it printed>
```

## Notes

- Redis has no published host port in this stack, which is why the reporter is
  a compose service rather than a host cron job.
- The webhook is read from the environment. Do not commit it, and do not follow
  the base64 encoded webhook strings in `routes/report.js`, which are not
  secret.
