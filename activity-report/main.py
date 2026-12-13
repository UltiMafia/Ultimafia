"""Run the presence sampler every minute and the Discord report every 15 minutes."""

import logging
import os
import threading
import time

import activity
import live_counts

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
    datefmt="%Y-%m-%d %I:%M:%S %p",
)
log = logging.getLogger("activity-report")

REPORT_MINUTES = max(1, int(os.environ.get("ACTIVITY_REPORT_MINUTES", "15")))


def report_forever():
    interval = REPORT_MINUTES * 60
    while True:
        try:
            activity.run()
        except Exception:
            log.exception("Activity report failed")
        time.sleep(max(1, interval - (time.time() % interval)))


def sample_forever():
    while True:
        try:
            live_counts.collect()
        except Exception:
            log.exception("Presence sample failed")
        time.sleep(max(1, 60 - (time.time() % 60)))


if __name__ == "__main__":
    try:
        live_counts.collect()
    except Exception:
        log.exception("Initial presence sample failed")
    if (os.environ.get("ACTIVITY_DISCORD_WEBHOOK") or "").strip():
        threading.Thread(target=report_forever, daemon=True).start()
    else:
        log.warning("ACTIVITY_DISCORD_WEBHOOK is not set; sampling only")
    sample_forever()
