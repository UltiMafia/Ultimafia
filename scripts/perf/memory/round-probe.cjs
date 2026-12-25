// Replay the upstream cache and response builder with synthetic in-memory I/O.
// No Redis/MongoDB client, production traffic, or live application imports.
'use strict';
const { execFileSync } = require('node:child_process');
const { resolve } = require('node:path');
const assert = require('node:assert/strict');

const base = '70b26ae21b52dc66d7a2fbd869969cbe2725a285';
const blob = '5768bbd9b9252f1daf1871676f8bdcea0e629396';
const repo = resolve(process.argv[2] || 'Ultimafia');
const git = (...args) => execFileSync('git', ['-C', repo, ...args], {encoding: 'utf8'});
assert.equal(git('rev-parse', base + ':modules/redis.js').trim(), blob);
const source = git('cat-file', 'blob', blob);
const begin = source.indexOf('async function _getCompRoundInfo(');
const end = source.indexOf('async function invalidateCompRoundCache(', begin);
assert(begin >= 0 && end > begin);
const builder = new Function('models', 'client', 'getUserInfoBulk', 'getRoundNextEvent',
  source.slice(begin, end) + '\nreturn getCompRoundInfo;');
const MiB = n => +(n / 1048576).toFixed(2);
const setup = { id: 'fixture', name: 'Fixture' };

function query(value) {
  return { select() { return this; }, populate() { return this; },
    sort() { return this; }, async lean() { return value; } };
}
async function scenario(games, clients, warm) {
  let cache, aggregations = 0, writes = 0, users = 0;
  const models = {
    CompetitiveSeason: { findOne: () => query({ number: 1, paused: false,
      setups: [setup], setupOrder: [[0]] }) },
    CompetitiveRound: { findOne: () => query({ number: 1 }) },
    CompetitiveGameCompletion: {
      async aggregate() {
        aggregations++;
        return Array.from({length: games}, (_, id) => ({
          game: { id: String(id), setup: {...setup} }, day: 1, valid: true,
          pointsEarnedByPlayers: Array.from({length: 12}, (_, p) => ({
            userId: 'u' + ((id * 12 + p) % 240), points: p % 3,
          })),
        }));
      },
    },
  };
  const client = {
    async getAsync() { return cache; },
    async setAsync(key, str) { cache = str; writes++; },
    expire(key, ttl) { assert.equal(ttl, 30); },
  };
  const get = builder(models, client, async ids => {
    users++;
    return Object.fromEntries(ids.map(id => [id, { id }]));
  }, () => null);
  if (warm) await get();
  aggregations = writes = users = 0;
  global.gc();
  const start = process.memoryUsage().heapUsed;
  // Hold simultaneously outstanding responses until all have resolved.
  let values = await Promise.all(Array.from({length: clients}, () => get()));
  const held = process.memoryUsage().heapUsed;
  for (const value of values) {
    assert.equal(value.gameCompletions.length, games);
    assert.equal(value.setupPlayCounts.fixture, games);
    assert.equal(JSON.stringify(value), cache);
  }
  const bytes = Buffer.byteLength(cache);
  values = null;
  await new Promise(resolve => setImmediate(resolve));
  global.gc();
  console.log(JSON.stringify({ games, clients, warm, aggregations, bulkUserFetches: users,
    cacheWrites: writes, responseBytesEach: bytes, heapDeltaAtResolutionMiB: MiB(held - start),
    heapDeltaAfterGCMiB: MiB(process.memoryUsage().heapUsed - start) }));
}

async function main() {
  if (!global.gc) throw new Error('Run node --expose-gc round-probe.cjs PATH_TO_UM');
  console.log(JSON.stringify({ base, blob, fixture: true }));
  for (const size of [10, 1000]) {
    await scenario(size, 1, false);
    await scenario(size, 8, false);
    await scenario(size, 8, true);
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
