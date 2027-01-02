#!/usr/bin/env python3
"""Export compact rated-game metadata from the Ultimafia archive SQLite DB.

The archive DB (`mafia.db` under Documents/ultimafia-alt-finder on the archive
host) stores each game's full JSON content. The site only needs a small subset
of fields to replay skill ratings, so this writes a small gzipped JSONL file:

    python3 scripts/export_skill_rating_archive.py /path/to/mafia.db \
        -o skill-rating-archive.jsonl.gz

Then copy the output somewhere the site/backend can read it and run:

    node migrations/backfillSkillRatings.js --archive=skill-rating-archive.jsonl.gz

To recalculate existing ratings after removing inactivity decay (requires this
SQLite archive because production prunes old games), run:

    node migrations/recalculateSkillRatingsNoDecay.js \
        --archive=skill-rating-archive.jsonl.gz

The export is intentionally lossy: game history, chat messages, users' full
profiles and everything else stay out. Only ranked/competitive Mafia games are
included because only those carry alignment data.
"""
import argparse
import gzip
import json
import sqlite3
import sys


def parse_map(value):
    if isinstance(value, dict):
        return value
    if not isinstance(value, str) or not value:
        return {}
    try:
        parsed = json.loads(value)
    except ValueError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def export_games(db_path, output_path, include_all_lobbies=True):
    uri = f"file:{db_path}?mode=ro"
    con = sqlite3.connect(uri, uri=True)
    con.row_factory = sqlite3.Row
    cur = con.cursor()

    written = 0
    seen = 0
    cur.execute("SELECT id, content FROM games")
    records = []
    for row in cur:
        seen += 1
        try:
            game = json.loads(row["content"])
        except ValueError:
            continue
        if game.get("type") != "Mafia":
            continue
        if not (game.get("ranked") or game.get("competitive")):
            continue
        if game.get("broken") or game.get("hadBots"):
            continue
        start_time = game.get("startTime")
        end_time = game.get("endTime")
        if not isinstance(start_time, (int, float)) or not isinstance(end_time, (int, float)):
            continue
        player_id_map = parse_map(game.get("playerIdMap"))
        alignment_map = parse_map(game.get("playerAlignmentMap"))
        if not player_id_map or not alignment_map:
            continue
        winners = game.get("winners") or []
        if not isinstance(winners, list):
            continue
        setup = game.get("setup")
        if isinstance(setup, dict):
            setup_id = setup.get("id") or ""
        elif isinstance(setup, str):
            setup_id = setup
        else:
            setup_id = ""

        records.append({
            "id": row["id"],
            "type": "Mafia",
            "startTime": int(start_time),
            "endTime": int(end_time),
            "ranked": bool(game.get("ranked")),
            "competitive": bool(game.get("competitive")),
            "skillRefunded": bool(game.get("skillRefunded")),
            "setupId": str(setup_id or ""),
            "playerIdMap": player_id_map,
            "playerAlignmentMap": alignment_map,
            "winners": [str(w) for w in winners],
            "players": [str(p) for p in (game.get("players") or [])],
        })

    records.sort(key=lambda r: (r["startTime"], r["id"]))

    out = gzip.open(output_path, "wt", encoding="utf-8") if output_path.endswith(".gz") else open(output_path, "w", encoding="utf-8")
    with out:
        for record in records:
            out.write(json.dumps(record, separators=(",", ":")) + "\n")
            written += 1
    con.close()
    return seen, written


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("db", help="path to mafia.db (SQLite archive)")
    parser.add_argument("-o", "--output", default="skill-rating-archive.jsonl.gz")
    args = parser.parse_args()
    seen, written = export_games(args.db, args.output)
    print(f"Scanned {seen} archive games, exported {written} rated Mafia games -> {args.output}")


if __name__ == "__main__":
    main()
