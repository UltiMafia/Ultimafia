"""Read-only Linux sampling and portable UM incident summaries. Python 3.9+."""
import argparse
import csv
import datetime as dt
import json
import math
import os
from pathlib import Path
import re
import sys
import time
from collections import defaultdict

MIB = 1024 * 1024
TAG = 'UM_MEM_V1 '
ROLES = {'www', 'games', 'chat', 'mongod', 'redis-server', 'nginx', 'pm2',
         'node', 'python', 'other', 'docker', 'activity-report'}
FIELDS = ('rss', 'heapUsed', 'external', 'arrayBuffers', 'oldSpace', 'swap',
          'roundRequests', 'requests', 'inFlight', 'cgCurrent', 'oomKill')


def read(path):
    return path.read_text(encoding='utf-8', errors='replace').strip()


def role(comm, path):
    if comm.startswith('redis-server'):
        return 'redis-server'
    if comm in ('mongod', 'nginx', 'dockerd', 'containerd'):
        return comm if comm in ROLES else 'docker'
    if comm.startswith(('PM2', 'pm2')):
        return 'pm2'
    if comm.startswith('python'):
        return 'python'
    if not comm.startswith(('node', 'www', 'games', 'chat')):
        return 'other'
    # Only recognize known entrypoints. Never persist a command line.
    try:
        with (path / 'cmdline').open('rb') as f:
            args = f.read(1024).replace(b'\0', b' ').decode(errors='replace')
        for token, name in (('bin/www', 'www'), ('Games/games.js', 'games'),
                            ('modules/chat.js', 'chat'), ('pm2-runtime', 'pm2')):
            if re.search(r'(?:^|[/ ])' + re.escape(token) + r'(?: |$)', args):
                return name
    except OSError:
        pass
    return 'node'


def stat_start(path):
    # A task name may itself contain spaces and parentheses. Field 22 is starttime.
    return read(path / 'stat').rsplit(')', 1)[1].split()[19]


def snapshot(root=Path('/proc')):
    mem = dict(re.findall(r'^(\w+):\s+(\d+)', read(root / 'meminfo'), re.M))
    boot = read(root / 'sys/kernel/random/boot_id')
    rows, missed = [], 0
    for path in root.iterdir():
        if not path.name.isdecimal():
            continue
        try:
            start = stat_start(path)
            status = dict(line.split(':', 1) for line in read(path / 'status').splitlines()
                          if ':' in line)
            if 'VmRSS' not in status:
                continue
            service = role(status['Name'].strip(), path)
            if stat_start(path) != start:
                missed += 1
                continue
            rows.append(dict(service=service, pid=int(path.name), run=boot + '-' + start,
                             rss=int(status['VmRSS'].split()[0]) * 1024,
                             swap=int(status.get('VmSwap', '0').split()[0]) * 1024))
        except (OSError, IndexError, KeyError, ValueError):
            missed += 1
    rows.sort(key=lambda r: -r['rss'])
    # Include UM candidates even if they are below the host's top 12.
    rows = [r for i, r in enumerate(rows) if i < 12 or r['service'] != 'other']
    return dict(ts=int(time.time() * 1000), available=int(mem['MemAvailable']) * 1024,
                swapFree=int(mem.get('SwapFree', 0)) * 1024, missed=missed, rows=rows)


def append_sample(folder, sample, limit=8 * MIB):
    payload = (json.dumps(sample, separators=(',', ':')) + '\n').encode()
    if len(payload) > limit:
        raise ValueError('one sample exceeds the rotation budget')
    path = folder / 'host.jsonl'
    if path.exists() and path.stat().st_size + len(payload) > limit:
        for n in (2, 1, 0):
            source = folder / ('host.jsonl' + ('.' + str(n) if n else ''))
            if source.exists():
                source.replace(folder / ('host.jsonl.' + str(n + 1)))
    with path.open('ab') as f:
        f.write(payload)


class Pressure:
    """One notification per sustained incident, then one when memory recovers."""

    def __init__(self, floor_mib, samples):
        self.floor = floor_mib * MIB
        self.samples = samples
        self.pending = 0
        self.active = False

    def observe(self, sample):
        available = sample['available']
        # Require 20% headroom on recovery so a noisy boundary stays quiet.
        crossing = available * 5 >= self.floor * 6 if self.active else available <= self.floor
        self.pending = self.pending + 1 if crossing else 0
        if self.pending < self.samples:
            return None
        self.pending = 0
        self.active = not self.active
        largest = sorted(sample.get('rows', []), key=lambda r: -r['rss'])[:3]
        return dict(event='memory_low' if self.active else 'memory_recovered',
                    ts=sample['ts'], available=available, threshold=self.floor,
                    largest=[dict(service=r['service'] if r['service'] in ROLES else 'other',
                                  pid=int(r['pid']), rss=int(r['rss'])) for r in largest])


def capture(args):
    if not Path('/proc/meminfo').exists():
        raise ValueError('capture runs on Linux. Use report here for saved logs.')
    os.umask(0o077)
    args.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    if args.directory.stat().st_mode & 0o077:
        raise ValueError('use a private, dedicated directory (mode 0700)')
    deadline = time.monotonic() + args.hours * 3600
    pressure = Pressure(args.low_mib, args.samples) if args.low_mib else None
    while True:
        sample = snapshot()
        event = pressure.observe(sample) if pressure else None
        if event:
            sample['event'] = event['event']
            print(json.dumps(event), flush=True)
        append_sample(args.directory, sample)
        if args.once or time.monotonic() + args.interval >= deadline:
            break
        time.sleep(args.interval)


def watch(args):
    pressure = Pressure(args.low_mib, args.samples)
    last = None
    for line in sys.stdin:
        try:
            raw = json.loads(line)
            t = timestamp(raw[args.time_field])
            if last is not None and t <= last:
                continue
            available = int(float(raw[args.available_field]) * args.scale)
            if available < 0:
                raise ValueError
        except (ValueError, KeyError, TypeError, OverflowError, OSError):
            pressure.pending = 0
            print('Skipped invalid memory sample', file=sys.stderr)
            continue
        last = t
        # Accept only these two fields from third-party logs.
        event = pressure.observe(dict(ts=t, available=available))
        if event:
            print(json.dumps(event), flush=True)
    if last is None:
        raise ValueError('no usable memory samples')


def timestamp(value):
    try:
        n = float(value)
        if not math.isfinite(n) or n < 0:
            raise ValueError('invalid time')
        result = int(n if n >= 1e11 else n * 1000)
    except ValueError:
        stamp = dt.datetime.fromisoformat(str(value).replace('Z', '+00:00'))
        if stamp.tzinfo is None:
            raise ValueError('timestamps need a timezone')
        result = int(stamp.timestamp() * 1000)
    utc(result)
    return result


def utc(t):
    return dt.datetime.fromtimestamp(t / 1000, dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def fmt(n):
    return f'{n / MIB:.1f}'


def lines(path):
    with path.open(encoding='utf-8-sig', errors='replace') as stream:
        if path.suffix.lower() == '.csv':
            yield from csv.DictReader(stream)
            return
        for line in stream:
            if TAG in line:
                line = line.split(TAG, 1)[1]
            elif not line.lstrip().startswith('{'):
                continue
            try:
                yield json.loads(line)
            except json.JSONDecodeError:
                yield None


def normalize(row, scale):
    service = str(row['service']).lower()
    # No passthrough of arbitrary names, arguments, user data or errors.
    if service not in ROLES:
        service = 'other'
    pid = int(row['pid'])
    run = str(row.get('run', '')).strip()
    if pid <= 0 or len(run) > 100:
        raise ValueError
    point = {'ts': timestamp(row['ts'])}
    for key in FIELDS:
        if row.get(key) in ('', None):
            continue
        value = float(row[key])
        if value < 0 or not math.isfinite(value):
            raise ValueError
        point[key] = int(value * (scale if key in FIELDS[:6] else 1))
    if 'rss' not in point:
        raise ValueError
    return (service, pid, run), point


def kernel_events(stream):
    # journalctl -k -o short-iso, or its JSON output with __REALTIME_TIMESTAMP.
    # Do not echo kernel messages or identifiers other than the victim PID.
    for line in stream:
        if 'Killed process ' not in line:
            continue
        try:
            if line.startswith('{'):
                entry = json.loads(line)
                t = int(entry['__REALTIME_TIMESTAMP']) // 1000
                message = entry['MESSAGE']
                utc(t)
            else:
                t = timestamp(line.split()[0])
                message = line
            match = re.search(r'(?:out of memory|oom-kill).*?Killed process (\d+)\b', message, re.I)
            if match:
                yield t, int(match[1])
        except (KeyError, ValueError, TypeError, OverflowError, OSError):
            continue


def low_water(points, key):
    # Compare minima in three equal time windows to reduce sensitivity to GC timing.
    span = points[-1]['ts'] - points[0]['ts']
    if span < 300_000:
        return None
    buckets = [[], [], []]
    for point in points:
        if key in point:
            index = min(2, (point['ts'] - points[0]['ts']) * 3 // span)
            buckets[index].append(point[key])
    if min(map(len, buckets)) >= 3:
        return ' / '.join(fmt(min(b)) for b in buckets)


def report(args):
    series = defaultdict(dict)
    host, invalid, duplicate, uncertain = {}, 0, 0, False
    mapping = dict(part.split('=', 1) for part in args.field)
    if set(mapping) - set(FIELDS) - {'ts', 'pid', 'service', 'run'}:
        raise ValueError('unknown destination field')
    stop = timestamp(args.until) if args.until else None
    start = timestamp(args.since) if args.since else None
    if start is not None and stop is not None and start > stop:
        raise ValueError('since must precede until')
    def include(t):
        return (start is None or start <= t) and (stop is None or t <= stop)
    for file in args.files:
        for raw in lines(file):
            try:
                if not isinstance(raw, dict):
                    raise ValueError
                if 'rows' in raw:
                    t = timestamp(raw['ts'])
                    if not include(t):
                        continue
                    rows = [dict(r, ts=t) for r in raw['rows']]
                    host[t] = (int(raw['available']), int(raw['swapFree']), int(raw['missed']),
                               {r['pid']: r['service'] for r in rows if r['service'] in ROLES})
                else:
                    rows = [raw]
                for row in rows:
                    data = {**row, **{dest: row[src] for dest, src in mapping.items()}}
                    key, point = normalize(data, {'bytes': 1, 'KiB': 1024, 'MiB': MIB}[args.units])
                    t = point['ts']
                    if not include(t):
                        continue
                    uncertain |= not bool(key[2])
                    if t in series[key]:
                        duplicate += 1
                    series[key][t] = point
            except (KeyError, ValueError, TypeError, OverflowError, OSError):
                invalid += 1
    print(f'Process runs {len(series)} | malformed records {invalid} | duplicate samples {duplicate}')
    if not series:
        raise ValueError('no usable samples in this window. Check field names, units and timestamps.')
    if uncertain:
        print('Missing run ID. PID reuse inside this window cannot be excluded.')
    if host:
        lowest = min(host, key=lambda t: host[t][0])
        print(f'Host minimum available {fmt(host[lowest][0])} MiB at {utc(lowest)} | '
              f'minimum free swap {fmt(min(v[1] for v in host.values()))} MiB | '
              f'skipped process reads {sum(v[2] for v in host.values())}')
    if args.kernel:
        count = 0
        with args.kernel.open(encoding='utf-8', errors='replace') as stream:
            for t, pid in kernel_events(stream):
                if not include(t):
                    continue
                count += 1
                before = max((s for s in host if s <= t and t - s <= 90000), default=None)
                service = host[before][3].get(pid, 'unknown') if before is not None else 'unknown'
                print(f'Kernel OOM victim {utc(t)} pid={pid} recent host sample={service}')
        print(f'Matched timestamped OOM kills {count}. A victim need not be the source of pressure.')
    runs = [sorted(v.values(), key=lambda p: p['ts']) for v in series.values()]
    def growth(points):
        return points[-1]['rss'] - points[0]['rss']
    ordered = sorted(zip(series, runs), key=lambda p: (growth(p[1]), max(x['rss'] for x in p[1])),
                     reverse=True)
    print('MiB by observed RSS change. Separate lines for separate runs. Growth alone does not establish a leak.')
    for (service, pid, _), points in ordered[:args.top]:
        a, z = points[0], points[-1]
        peak = max(points, key=lambda p: p['rss'])
        print(f'{service} pid={pid} n={len(points)} {utc(a["ts"])} .. {utc(z["ts"])} '
              f'RSS {fmt(a["rss"])} -> {fmt(z["rss"])} delta {fmt(growth(points))} '
              f'peak {fmt(peak["rss"])} at {utc(peak["ts"])}')
        details = []
        for key in ('heapUsed', 'oldSpace', 'external', 'arrayBuffers', 'swap', 'cgCurrent'):
            if key in a and key in z:
                details.append(f'{key} {fmt(a[key])}->{fmt(z[key])}')
        for key in ('requests', 'roundRequests', 'oomKill'):
            if key in a and key in z:
                details.append(f'{key} change {z[key] - a[key]} (last {z[key]})')
        if details:
            print('  ' + ' | '.join(details))
        for key in ('rss', 'heapUsed', 'oldSpace', 'external'):
            floors = low_water(points, key)
            if floors:
                print(f'  {key} minima by third {floors}')
    if args.timeline:
        # Never overwrite an input, and do not export arbitrary source fields.
        with args.timeline.open('x', encoding='utf-8', newline='') as out:
            writer = csv.writer(out)
            writer.writerow(['ts', 'utc', 'service', 'pid', 'run', *FIELDS])
            for index, ((service, pid, _), points) in enumerate(ordered, 1):
                for row in points:
                    writer.writerow([row['ts'], utc(row['ts']), service, pid, index,
                                     *(row.get(k, '') for k in FIELDS)])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(required=True)
    cap = sub.add_parser('capture', help='sample Linux /proc without restarting UM')
    cap.add_argument('directory', type=Path)
    cap.add_argument('--once', action='store_true')
    cap.add_argument('--interval', type=int, default=30)
    cap.add_argument('--hours', type=int, default=24)
    cap.set_defaults(func=capture)
    stream = sub.add_parser('watch', help='read host memory JSONL on stdin, emit alert events on stdout')
    stream.add_argument('--time-field', default='ts')
    stream.add_argument('--available-field', default='available')
    stream.add_argument('--scale', type=int, choices=[1, 1024, MIB], default=1,
                        help='bytes per input unit')
    stream.set_defaults(func=watch)
    for cmd in (cap, stream):
        cmd.add_argument('--low-mib', type=int, required=cmd is stream,
                         help='alert at or below this many MiB of available host memory')
        cmd.add_argument('--samples', type=int, default=3, help='consecutive readings per transition')
    rep = sub.add_parser('report', help='read snapshots, worker logs or a mapped CSV/JSONL export')
    rep.add_argument('files', type=Path, nargs='+')
    rep.add_argument('--field', action='append', default=[], metavar='DEST=SOURCE')
    rep.add_argument('--units', choices=['bytes', 'KiB', 'MiB'], default='bytes')
    rep.add_argument('--since')
    rep.add_argument('--until')
    rep.add_argument('--kernel', type=Path, help='optional short-iso or JSON kernel journal')
    rep.add_argument('--top', type=int, default=20)
    rep.add_argument('--timeline', type=Path, help='new CSV path for all runs in the window')
    rep.set_defaults(func=report)
    args = parser.parse_args()
    if getattr(args, 'samples', 1) < 1 or (getattr(args, 'low_mib', None) is not None and args.low_mib < 1):
        parser.error('samples and low-mib must be positive')
    if getattr(args, 'top', 1) < 1 or getattr(args, 'interval', 30) < 5 or getattr(args, 'hours', 1) < 1:
        parser.error('top and hours must be positive, interval at least five seconds')
    try:
        args.func(args)
    except (ValueError, OSError, csv.Error) as exc:
        parser.error(str(exc))


if __name__ == '__main__':
    main()
