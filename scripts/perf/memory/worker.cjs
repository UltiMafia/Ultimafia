// Optional Node 22 preload. It has no dependencies on UM or its datastores.
'use strict';
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { channel } = require('node:diagnostics_channel');
const { getHeapSpaceStatistics } = require('node:v8');
const { isMainThread } = require('node:worker_threads');

function identify(path) {
  const file = (path || '').replaceAll('\\', '/');
  if (/(^|\/)bin\/www$/.test(file)) return 'www';
  if (/(^|\/)Games\/games\.js$/.test(file)) return 'games';
  if (/(^|\/)modules\/chat\.js$/.test(file)) return 'chat';
}

function cgroup() {
  const result = {};
  try {
    // Only report a v2 cgroup mounted at this process's namespace root.
    if (!/^0::\/$/m.test(readFileSync('/proc/self/cgroup', 'utf8'))) return result;
    result.cgCurrent = Number(readFileSync('/sys/fs/cgroup/memory.current', 'utf8'));
    const events = readFileSync('/sys/fs/cgroup/memory.events', 'utf8');
    const kill = events.match(/^oom_kill (\d+)$/m);
    if (kill) result.oomKill = Number(kill[1]);
  } catch {
    // Optional on older kernels, outside Linux and in restricted containers.
  }
  return result;
}

function start(service) {
  const run = randomUUID();
  let requests = 0, roundRequests = 0, inFlight = 0;
  if (service === 'www') {
    channel('http.server.request.start').subscribe(({ request, response }) => {
      requests++;
      if (/^\/api\/competitive\/roundInfo(?:\/)?(?:[?]|$)/.test(request.url)) roundRequests++;
      inFlight++;
      response.once('close', () => { inFlight--; });
    });
  }
  function sample() {
    if (!process.stderr.writable || process.stderr.writableNeedDrain) return;
    const { rss, heapUsed, external, arrayBuffers } = process.memoryUsage();
    const oldSpace = getHeapSpaceStatistics().find(s => s.space_name === 'old_space');
    const row = {
      ts: Date.now(), service, run, pid: process.pid, rss, heapUsed, external, arrayBuffers,
      oldSpace: oldSpace?.space_used_size, ...cgroup(),
      ...(service === 'www' ? { requests, roundRequests, inFlight } : {}),
    };
    process.stderr.write('UM_MEM_V1 ' + JSON.stringify(row) + '\n');
  }
  sample();
  const seconds = Number(process.env.UM_MEM_SECONDS);
  setInterval(sample, (Number.isInteger(seconds) && seconds >= 5 && seconds <= 600
    ? seconds : 30) * 1000).unref();
}

if (isMainThread && process.env.UM_MEM_ENABLE === '1') {
  // PM2 fork mode may populate pm_exec_path only after its process wrapper starts.
  setImmediate(() => {
    const role = identify(process.env.pm_exec_path) || identify(process.argv[1]);
    if (role) start(role);
  }).unref();
}
