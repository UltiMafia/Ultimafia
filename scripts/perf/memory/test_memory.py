import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
import memory


class MemoryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.tmp = Path(temp.name)

    def report(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), patch.object(sys, 'argv', ['memory', 'report', *map(str, args)]):
            memory.main()
        return out.getvalue()

    def test_linux_proc(self):
        root = self.tmp
        (root / 'meminfo').write_text('MemAvailable: 51200 kB\nSwapFree: 10240 kB\n')
        boot = root / 'sys/kernel/random'
        boot.mkdir(parents=True)
        (boot / 'boot_id').write_text('boot1')
        for pid, cmd in enumerate(['bin/www', 'Games/games.js', 'modules/chat.js'], 1):
            proc = root / str(pid)
            proc.mkdir()
            (proc / 'stat').write_text('1 (node x)y) S ' + '0 ' * 18 + '501 0 0')
            (proc / 'status').write_text('Name:\tnode\nVmRSS: 2048 kB\nVmSwap: 12 kB\n')
            (proc / 'cmdline').write_bytes(('node\0/home/um/' + cmd + '\0SECRET').encode())
        (root / '123').mkdir()
        sample = memory.snapshot(root)
        self.assertEqual(sample['missed'], 1)
        self.assertEqual(sample['available'], 50 * memory.MIB)
        self.assertEqual({r['service'] for r in sample['rows']}, {'www', 'games', 'chat'})
        self.assertEqual(sample['rows'][0]['run'], 'boot1-501')
        self.assertNotIn('SECRET', json.dumps(sample))
        memory.append_sample(root, sample)
        output = self.report(root / 'host.jsonl')
        self.assertIn('minimum available 50.0', output)
        self.assertIn('RSS 2.0', output)

    def test_bounded_rotation(self):
        for i in range(10):
            memory.append_sample(self.tmp, {'i': i}, limit=8)
        self.assertEqual(len(list(self.tmp.iterdir())), 4)
        self.assertEqual(json.loads((self.tmp / 'host.jsonl.3').read_text()), {'i': 6})

    def test_restarts_corruption_and_window(self):
        path = self.tmp / 'docker.log'
        def sample(t, run, rss):
            return 'pm2 | UM_MEM_V1 ' + json.dumps(dict(ts=1797033600 + t, pid=42,
                service='games', run=run, rss=rss * memory.MIB, note='SECRET')) + '\n'
        path.write_text('normal logs\n' + sample(30, 'a', 80) + sample(0, 'a', 30)
                        + sample(30, 'a', 80) + sample(60, 'b', 11) + 'UM_MEM_V1 {"pid":')
        csv_path = self.tmp / 'growth.csv'
        result = self.report(path, '--timeline', csv_path)
        self.assertIn('Process runs 2 | malformed records 1 | duplicate samples 1', result)
        self.assertIn('delta 50.0', result)
        self.assertNotIn('SECRET', csv_path.read_text() + result)
        self.assertIn('Process runs 1', self.report(csv_path, '--since', '1797033660'))
        self.assertIn('delta 50.0', self.report(csv_path, '--until', '1797033630'))

    def test_mapped_csv(self):
        path = self.tmp / 'aspect.csv'
        path.write_text('when,app,pid,kb\n2026-12-11T20:00:00Z,chat,7,1024\n'
                        '2026-12-11T12:00:10-08:00,chat,7,3072\n')
        output = self.report(path, '--field', 'ts=when', '--field', 'service=app',
                             '--field', 'rss=kb', '--units', 'KiB')
        self.assertIn('PID reuse', output)
        self.assertIn('chat pid=7 n=2', output)
        self.assertIn('delta 2.0', output)

    def test_reject_empty_input(self):
        path = self.tmp / 'no.log'
        path.write_text('not a sample\n')
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as e:
            self.report(path)
        self.assertEqual(e.exception.code, 2)

    def test_oom_correlation_and_minima(self):
        path = self.tmp / 'host.jsonl'
        start = memory.timestamp('2026-12-11T12:00:00Z')
        for i in range(12):
            memory.append_sample(self.tmp, dict(ts=start + i * 30000, available=100, swapFree=0,
                missed=0, rows=[dict(pid=12, service='www', run='start1',
                                     rss=(120 + i) * memory.MIB)]))
        journal = self.tmp / 'kernel.txt'
        journal.write_text('2026-12-11T12:05:40+0000 box kernel: Out of memory: Killed process 12 (SECRET)\n'
                           + json.dumps(dict(__REALTIME_TIMESTAMP=(start + 900000) * 1000,
                               MESSAGE='Memory cgroup out of memory: Killed process 12 (SECRET)')) + '\n')
        output = self.report(path, '--kernel', journal)
        self.assertIn('recent host sample=www', output)
        self.assertIn('recent host sample=unknown', output)
        self.assertNotIn('SECRET', output)
        self.assertIn('minima by third 120.0 / 124.0 / 128.0', output)

    def test_alert_and_recovery(self):
        sample = dict(ts=123, rows=[dict(service="www", pid=12, rss=500, args="SECRET")])
        p = memory.Pressure(100, 2)
        events = []
        for mib in [98, 110, 100, 98, 77, 102, 118, 120, 119, 120, 130, 95, 95]:
            event = p.observe(dict(sample, available=mib * memory.MIB))
            if event:
                events.append(event)
        self.assertEqual([e["event"] for e in events],
                         ["memory_low", "memory_recovered", "memory_low"])
        self.assertEqual(events[0]["largest"], [dict(service="www", pid=12, rss=500)])
        self.assertNotIn("SECRET", json.dumps(events))

    def test_watch_existing_log(self):
        args = ["memory", "watch", "--low-mib", "100", "--samples", "2", "--scale", "1048576",
                "--time-field", "time", "--available-field", "free_mib"]
        lines = [json.dumps(dict(time=1797033600 + i, free_mib=n, token="SECRET"))
                 for i, n in [(0, 99), (0, 99), (1, 130), (2, 88), (3, 89), (4, 87),
                              (5, 140), (6, 150)]]
        output = io.StringIO()
        with patch.object(sys, "argv", args), patch.object(sys, "stdin", io.StringIO(chr(10).join(lines))):
            with contextlib.redirect_stdout(output):
                memory.main()
        events = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual([e["event"] for e in events], ["memory_low", "memory_recovered"])
        self.assertEqual(events[0]["ts"], 1797033603000)
        self.assertNotIn("SECRET", output.getvalue())

    def node(self, code, enabled='1', entry='bin/www'):
        return subprocess.run(['node', '--require', str(BASE / 'worker.cjs'), '-e', code],
            env={**os.environ, 'UM_MEM_ENABLE': enabled, 'pm_exec_path': '/home/um/' + entry,
                 'UM_MEM_SECONDS': '5'}, timeout=12, check=True, text=True,
            capture_output=True).stderr

    def test_default_off_unrelated_and_exit(self):
        self.assertEqual(self.node('setTimeout(()=>{}, 50)', '0'), '')
        self.assertEqual(self.node('setTimeout(()=>{}, 50)', entry='scripts/random.js'), '')
        for entry, service in [('Games/games.js', 'games'), ('modules/chat.js', 'chat')]:
            sample = self.node('setTimeout(()=>{}, 50)', entry=entry)
            self.assertIn('"service":"' + service + '"', sample)
            self.assertEqual(len(sample.splitlines()), 1)

    def test_real_node_round_request(self):
        output = self.node("""
          const http = require('node:http');
          const server = http.createServer((req, res) => res.end('ok'));
          server.listen(0, '127.0.0.1', async () => {
            const origin = 'http://127.0.0.1:' + server.address().port;
            for(const path of ['/api/competitive/roundInfo?secret=SECRET','/api/other']) {
              await (await fetch(origin + path)).text();
            }
            server.close();
          });
          setTimeout(() => {}, 5500);
        """)
        self.assertNotIn('SECRET', output)
        rows = [json.loads(line.split(memory.TAG)[1]) for line in output.splitlines()]
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]['run'], rows[1]['run'])
        self.assertEqual(rows[-1]['roundRequests'], 1)
        self.assertEqual(rows[-1]['requests'], 2)
        self.assertEqual(rows[-1]['inFlight'], 0)
        self.assertGreater(rows[-1]['heapUsed'], 0)
        path = self.tmp / 'worker.log'
        path.write_text(output)
        self.assertIn('roundRequests change 1', self.report(path))

    def test_pm2_fork_if_available(self):
        repo = Path(os.environ.get('UM_CHECKOUT', BASE.parents[2])).resolve()
        fork = repo / 'node_modules/pm2/lib/ProcessContainerFork.js'
        if not fork.exists():
            self.skipTest('optional UM checkout with PM2 unavailable')
        for entry, service in [('bin/www', 'www'), ('Games/games.js', 'games'),
                               ('modules/chat.js', 'chat')]:
            path = self.tmp / entry
            path.parent.mkdir(exist_ok=True)
            path.write_text('setTimeout(() => {}, 100);')
            child = subprocess.run(['node', str(fork)], text=True, timeout=8, capture_output=True,
                env={**os.environ, 'UM_MEM_ENABLE': '1', 'pm_exec_path': str(path),
                     'NODE_OPTIONS': '--require="' + (BASE / 'worker.cjs').as_posix() + '"'})
            self.assertEqual(child.returncode, 0, child.stderr)
            self.assertIn('"service":"' + service + '"', child.stderr)


if __name__ == '__main__':
    unittest.main()
