"""Build a private UltiMafia Wrapped snapshot from the read-only archive."""
import argparse
from bisect import bisect_right
from collections import Counter, defaultdict
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import sqlite3
import sys


def unpack(value):
    return json.loads(value) if isinstance(value, str) else value or {}


def profile():
    return dict(games=0, wins=0, losses=0, ms=0, messages=0, days=set(),
                roles=Counter(), setups=Counter(), tables=Counter(),
                said=Counter(), heard=Counter(), voted=Counter(), votedBy=Counter(),
                votes=0, mafiaVotes=0, months=Counter())


def count_social(game, seats, people, alignments):
    names = {name.casefold(): uid for uid, name in seats.values() if name}
    pattern = (re.compile(r'(?<!\w)(?:' + '|'.join(map(re.escape, sorted(names, key=len, reverse=True))) + r')(?!\w)')
               if names else None)
    senders = {uid: uid for uid in names.values()}
    senders.update({seat: uid for seat, (uid, _) in seats.items()})
    by_seat = {seat: uid for seat, (uid, _) in seats.items()}
    for phase, state in unpack(game.get('history')).items():
        if phase.startswith('-'):
            continue
        for meeting in state.get('meetings', {}).values():
            if meeting.get('actionName') != 'Vote to Condemn':
                continue
            # Hidden ballots use anonIds instead of seat IDs in the record.
            if not meeting.get('anonymous') and not meeting.get('anonymousVotes'):
                for vote in meeting.get('voteRecord', []):
                    if vote.get('type') != 'vote':
                        continue
                    voter = by_seat.get(vote.get('voterId'))
                    target = by_seat.get(vote.get('target'))
                    if voter is None or target is None or voter == target:
                        continue
                    people[voter]['votes'] += 1
                    people[voter]['voted'][target] += 1
                    people[target]['votedBy'][voter] += 1
                    if alignments.get(target) == 'Mafia':
                        people[voter]['mafiaVotes'] += 1
            for msg in meeting.get('messages', []):
                # Whispers share the village meeting. History serializes the
                # prefix, not necessarily the ability or recipient list.
                if (msg.get('prefix') or msg.get('abilityName') == 'Whisper'
                        or msg.get('alive') is False):
                    continue
                sender = senders.get(msg.get('senderId'))
                text = msg.get('content')
                if not sender or not isinstance(text, str) or pattern is None:
                    continue
                people[sender]['messages'] += 1
                for match in pattern.finditer(text.casefold()):
                    target = names[match.group()]
                    if target != sender:
                        people[sender]['said'][target] += 1
                        people[target]['heard'][sender] += 1


def build(games, year, since=None):
    people = defaultdict(profile)
    labels = {}
    dates = Counter()
    for game in games:
        start, end = game.get('startTime'), game.get('endTime')
        if (game.get('type') != 'Mafia' or game.get('private') or not start
                or not end or end <= start):
            continue
        day = datetime.fromtimestamp(start / 1000, timezone.utc).date().isoformat()
        if not day.startswith(str(year) + '-') or (since and day < since):
            continue
        users = {u['id'] for u in game.get('users', []) if u and u.get('id') and not u.get('guest')}
        roster = dict(zip(game['players'], game['names']))
        seats = {seat: (uid, roster[seat]) for uid, seat in unpack(game['playerIdMap']).items()
                 if uid in users and seat in roster}
        if not seats:
            continue
        dates[day] += 1
        roles = unpack(game.get('playerRoleMap'))
        alignments = unpack(game.get('playerAlignmentMap'))
        winners = set(game.get('winners') or [])
        setup = (game.get('setup') or {}).get('name')
        for seat, (uid, name) in seats.items():
            p = people[uid]
            p['games'] += 1
            p['ms'] += end - start
            p['days'].add(day)
            p['months'][day[:7]] += 1
            if winners.intersection(roster):
                p['wins' if seat in winners else 'losses'] += 1
            if roles.get(uid):
                p['roles'][roles[uid]] += 1
            if setup:
                p['setups'][setup] += 1
            if not game.get('anonymousGame') and name:
                if uid not in labels or start > labels[uid][0]:
                    labels[uid] = (start, name)
                p['tables'].update(other for other, label in seats.values() if other != uid and label)
        if not game.get('anonymousGame'):
            count_social(game, seats, people, alignments)

    volumes = sorted(p['games'] for p in people.values())
    for uid, p in people.items():
        p['name'] = labels.get(uid, (0, None))[1]
        p['rank'] = len(volumes) - bisect_right(volumes, p['games']) + 1
        p['days'] = len(p['days'])
        for key in ('said', 'heard', 'voted', 'votedBy', 'tables', 'roles', 'setups'):
            peers = key in ('said', 'heard', 'voted', 'votedBy', 'tables')
            grouped = {}
            for k, n in p[key].most_common():
                label = labels[k][1] if peers and k in labels and labels[k][1] else k
                grouped[label] = grouped.get(label, 0) + n
            p[key] = [[label, n] for label, n in sorted(grouped.items(), key=lambda item: -item[1])[:5]]
    if not dates:
        raise ValueError('No eligible games')
    return dict(year=year, first=min(dates), last=max(dates), population=len(people),
                total=sum(dates.values()), players=people)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('year', type=int)
    parser.add_argument('--since', help='First covered UTC date (YYYY-MM-DD)')
    args = parser.parse_args()
    with sqlite3.connect(args.archive.resolve().as_uri() + '?mode=ro', uri=True) as db:
        rows = db.execute('SELECT content FROM games')
        result = build((json.loads(row[0]) for row in rows), args.year, args.since)
        json.dump(result, sys.stdout, separators=(',', ':'))
