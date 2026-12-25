# Diagnosing memory pressure

These optional tools run separately from the application. Start with existing logs. Use Python 3.9+ and run the examples from this directory. Keep process and system logs private.

## Warn on low headroom

If a logger already emits one JSON object per line with a timestamp and available **host** memory, pipe it into the watcher. This example uses Unix time and available memory in KiB.

```sh
python3 memory.py watch --time-field timestamp --available-field available_kib --scale 1024 --low-mib 512 --samples 3 < samples.jsonl
```

Choose the threshold for the instance. The example emits one memory_low event after three consecutive readings at or below 512 MiB. It emits one memory_recovered event after three readings at least 20% above the threshold. It ignores repeated or older timestamps. Send the JSON lines on stdout to an existing alert handler. No automatic messages, network requests or restarts. State resets when the watcher exits. Default fields are ts and available in bytes. Supply a single ordered time series at a steady cadence.

If only process logs are available, collect host data on Linux without restarting any service. Run one sampler per private directory. It reads /proc, records host PID and start time, RSS, swap and available memory. It can include the three largest resident processes in a notification. It recognizes known entrypoints when visible and never writes command lines.

```sh
python3 memory.py capture ./samples --interval 30 --hours 24 --low-mib 512
```

Use --once for a smoke check. Alerts are off in capture mode unless --low-mib is supplied. Four rotating files use up to 32 MiB. Copy the relevant window before rotation. The sampler includes the largest 12 processes and recognized services. Restricted visibility, sample spacing and rotation limit coverage.

## Investigate a crash offline

Use a separate machine for analysis. The reader holds selected samples in memory. Keep one host, PID namespace and unit convention per report. Supply --since and --until in UTC to narrow the incident. Optional --kernel takes a matching kernel journal in short-iso or JSON format. Omit it if unavailable.

```sh
python3 memory.py report ./samples/host.jsonl* --kernel kernel.log --timeline host.csv
python3 memory.py report workers.csv --field ts=time --field service=name --field rss=rss_kib --field run=started_at --units KiB
```

Input can also be CSV or JSONL with ts (ISO time with zone, Unix seconds or milliseconds), service, pid, rss in bytes and preferably a unique run ID. The report orders runs by RSS change. Compare peaks and minima over three time windows. A PID without a run ID can be reused. A kernel OOM victim is matched only against the latest preceding host sample within 90 seconds. The victim may differ from the process driving pressure. Never equate container and host PIDs or add shared RSS pages together.

## Optional worker detail

Only if needed, try the worker preload on a test backend first. For a planned start, add `--require=/absolute/path/worker.cjs` to the backend's existing NODE_OPTIONS and set UM_MEM_ENABLE=1. Verify www, games and chat each emit UM_MEM_V1 lines on stderr. Use plain logs with the tag intact. Remove both settings on a subsequent start to disable.

```sh
python3 memory.py report worker.log --timeline workers.csv
```

The default interval is 30 seconds. UM_MEM_SECONDS accepts 5 to 600. Compare heap, old space and external memory with traffic and periodic work. ArrayBuffers overlap external memory. When available, cgCurrent and oomKill refer to the whole cgroup. Multiple workers can report the same values. No request URLs, headers, user content or heap dumps are recorded.

## Reproduce round history work

With Node 22 and Git, run from this directory in a checkout containing 70b26ae21. The script reads a pinned module blob and substitutes synthetic aggregation, user and cache responses. It never starts the site or a database.

```sh
node --expose-gc round-probe.cjs ../../..
python3 -B test_memory.py -v
```

Compare cold concurrent requests with a warm cache for the same round. Check how much memory remains after collection. This measures duplicate work under synthetic load. Establish which process grew during the incident before drawing conclusions about the crash. The PM2 test uses the checkout's installed fork launcher with dummy entrypoints and skips when unavailable. UM_CHECKOUT can point to another checkout with PM2 installed.
