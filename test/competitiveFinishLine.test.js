const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const vm = require("node:vm");

const modulePath = require.resolve("../modules/competitive");
const actualRequire = createRequire(modulePath);
const source = readFileSync(modulePath, "utf8");

function fixture({ now, maxFortune = 0, crossedAt = now, failAfterGrant = false, pending = [], ...fields }) {
  const round = {
    _id: "round", number: 1, startDate: "2026-12-01", currentDay: 8,
    remainingOpenDays: 0, remainingReviewDays: 4, openPhaseEndedAt: null,
    completed: false, accounted: false, ...fields,
  };
  const state = { hearts: 3, resets: 0, invalidations: 0 };
  const season = { number: 12, currentRound: 1, paused: false };
  let grantAt = null;
  let beforeWrite;
  let resetGate;
  let resetStarted;
  const date = () => Date.parse(now);
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [date()])); }
    static now() { return date(); }
  }
  const query = fn => ({ sort() { return this; }, lean: async () => fn() });
  function updateRound(filter, update) {
    function matches(query) {
      return Object.entries(query).every(([key, value]) => {
        if (key === "$or") return value.some(matches);
        if (value === null) return round[key] == null;
        if (value && typeof value === "object" && "$exists" in value)
          return Object.hasOwn(round, key) === value.$exists;
        if (value && typeof value === "object") return round[key] > value.$gt;
        return round[key] === value;
      });
    }
    return {
      exec: async () => {
        if (beforeWrite) {
          const action = beforeWrite;
          beforeWrite = null;
          action(round);
        }
        if (!matches(filter)) return { matchedCount: 0, modifiedCount: 0 };
        Object.assign(round, update.$set);
        for (const [key, value] of Object.entries(update.$inc || {})) round[key] += value;
        return { matchedCount: 1, modifiedCount: 1, nModified: 1 };
      },
    };
  }
  const deps = {
    "../db/models": {
      CompetitiveSeason: { findOne: () => query(() => ({ ...season })) },
      CompetitiveRound: {
        findOne: filter => query(() => filter.completed === true && !round.completed ? null : { ...round }),
        updateOne: updateRound,
      },
      CompetitiveGameCompletion: { aggregate: async stages => stages.some(stage => stage.$setWindowFields)
        ? [{ crossedAt: Date.parse(crossedAt) }]
        : [{ maxFortune }] },
      User: { updateMany: (_, change) => ({ exec: async () => {
        if (change.$inc) {
          const at = change.$set?.competitiveHeartGrantAt;
          if (at === undefined || grantAt !== at) state.hearts += change.$inc.goldHearts;
          grantAt = at;
          if (failAfterGrant) { failAfterGrant = false; throw new Error("partial grant"); }
        } else {
          state.hearts = change.$set.goldHearts;
          state.resets++;
          if (resetGate) {
            const gate = resetGate;
            resetGate = null;
            resetStarted();
            await gate;
          }
        }
      } }) },
    },
    "./redis": {
      hasPendingCompetitiveResults: async (_, __, cutoff) => pending.some(end => end < cutoff),
      invalidateCompRoundCache: async () => { state.invalidations++; },
      invalidateAllCachedUsers: async () => {},
    },
    mongodb: { ObjectID: id => id },
    shortid: {},
    "../routes/utils": {},
  };
  const mod = { exports: {} };
  vm.runInNewContext(source, {
    module: mod,
    require: id => Object.hasOwn(deps, id) ? deps[id] : actualRequire(id),
    Date: Clock,
    console: { log() {} },
  }, { filename: modulePath });
  return {
    api: mod.exports, round, state, setNow: value => { now = value; },
    beforeNextWrite(fn) { beforeWrite = fn; },
    scoreResult(fortune) { pending = []; maxFortune = fortune; },
    holdNextReset() {
      let release;
      resetGate = new Promise(resolve => { release = resolve; });
      const started = new Promise(resolve => { resetStarted = resolve; });
      return { started, release };
    },
  };
}

describe("competitive finish line", function () {
  it("does not close or grant against a clock that Restart just replaced", async function () {
    const restarted = Date.parse("2026-12-12T00:00:01Z");
    for (const clock of ["2026-12-09T00:00:00Z", "2026-12-10T00:00:00Z"]) {
      const { api, state, round, beforeNextWrite } = fixture({
        now: "2026-12-09T00:00:01Z", clockEndsAt: Date.parse(clock),
      });
      beforeNextWrite((live) => { live.clockEndsAt = restarted; });
      await api.progressCompetitive();
      assert.equal(round.clockEndsAt, restarted);
      assert.equal(round.openPhaseEndedAt, null);
      assert.equal(state.hearts, 3);
      assert.equal(round.currentDay, 8);
    }
  });

  it("starts grace at a configured deadline without granting another day", async function () {
    const clockEndsAt = Date.parse("2026-12-09T00:00:00Z");
    const { api, round, state, setNow } = fixture({
      now: "2026-12-09T00:00:01Z", clockEndsAt, graceHours: 2, finishLinePoints: null,
    });
    await api.progressCompetitive();
    assert.equal(round.openPhaseEndedAt, clockEndsAt);
    assert.equal(state.hearts, 3);
    setNow("2026-12-09T02:00:00Z");
    await api.progressCompetitive();
    assert.equal(round.completed, true);
    assert.equal(state.hearts, 0);
  });

  it("gives a crossing just after midnight the entire new day", async function () {
    const { api, round } = fixture({
      now: "2026-12-09T00:04:00Z", crossedAt: "2026-12-09T00:00:01Z",
      maxFortune: 1000, finishLinePoints: 1000, finishAtNextDay: true,
    });
    await api.progressCompetitive();
    assert.equal(round.openPhaseEndedAt, Date.parse("2026-12-10T00:00:00Z"));
  });

  it("ignores a stale scoring write after a moderator disables the finish line", async function () {
    const { api, round } = fixture({
      now: "2026-12-09T00:04:00Z", maxFortune: 2000, finishLinePoints: 1500,
    });
    const snapshot = { ...round };
    round.finishLinePoints = null;
    assert.equal(await api.checkFortuneHammerAndEndOpenPhase(12, snapshot), false);
    assert.equal(await api.checkFortuneHammerAndEndOpenPhase(12, round), false);
    assert.equal(round.openPhaseEndedAt, null);
  });

  it("keeps granting hearts past the old time limit without scheduling a cutoff", async function () {
    const { api, round, state } = fixture({ now: "2026-12-09T00:00:01Z", maxFortune: 1499 });
    await api.progressCompetitive();
    await api.progressCompetitive();
    assert.equal(round.currentDay, 9);
    assert.equal(round.openPhaseEndedAt, null);
    assert.equal(state.hearts, 7);
    assert.equal(round.completed, false);
  });

  it("starts grace at the next UTC midnight and completes 24 hours later", async function () {
    const { api, round, state, setNow } = fixture({ now: "2026-12-08T23:59:59Z", maxFortune: 1500 });
    assert.equal(await api.checkFortuneHammerAndEndOpenPhase(12, { ...round }), true);
    assert.equal(round.openPhaseEndedAt, Date.parse("2026-12-09T00:00:00Z"));
    setNow("2026-12-09T00:00:00Z");
    await api.progressCompetitive();
    assert.equal(state.hearts, 3);
    setNow("2026-12-09T23:59:59Z");
    await api.progressCompetitive();
    assert.equal(round.completed, false);
    setNow("2026-12-10T00:00:00Z");
    await api.progressCompetitive();
    await api.accountCompetitiveRounds();
    assert.equal(round.completed, true);
    assert.equal(round.dateCompleted, "2026-12-10");
    assert.equal(round.currentDay + round.remainingReviewDays, 13);
    assert.equal(state.resets, 1);
  });

  it("does not move the deadline when concurrent completions see the same open round", async function () {
    const { api, round, state } = fixture({ now: "2026-12-09T00:00:00Z", maxFortune: 1501 });
    const snapshot = { ...round };
    const result = await Promise.all([api.checkFortuneHammerAndEndOpenPhase(12, snapshot), api.checkFortuneHammerAndEndOpenPhase(12, snapshot)]);
    assert.deepEqual(result, [true, false]);
    assert.equal(round.openPhaseEndedAt, Date.parse("2026-12-10T00:00:00Z"));
    assert.equal(state.invalidations, 1);
  });

  it("derives the cutoff from the scored game even if detection crosses midnight", async function () {
    const { api, round } = fixture({ now: "2026-12-09T00:00:01Z", crossedAt: "2026-12-08T23:59:59Z", maxFortune: 1500 });
    await api.checkFortuneHammerAndEndOpenPhase(12, { ...round });
    assert.equal(round.openPhaseEndedAt, Date.parse("2026-12-09T00:00:00Z"));
  });

  it("withholds the midnight heart grant while pre-midnight results are still being saved", async function () {
    const endedAt = "2026-12-08T23:59:59Z";
    const { api, round, state, scoreResult } = fixture({
      now: "2026-12-09T00:01:00Z", crossedAt: endedAt, maxFortune: 1499, pending: [Date.parse(endedAt)],
    });
    await api.progressCompetitive();
    assert.equal(state.hearts, 3);
    assert.equal(round.currentDay, 8);
    scoreResult(1500);
    await api.progressCompetitive();
    assert.equal(round.openPhaseEndedAt, Date.parse("2026-12-09T00:00:00Z"));
    assert.equal(state.hearts, 3);
  });

  it("retries a partial heart grant once per account without losing the daily drop", async function () {
    const { api, round, state } = fixture({ now: "2026-12-09T00:00:01Z", failAfterGrant: true });
    await assert.rejects(api.progressCompetitive(), /partial grant/);
    assert.equal(round.currentDay, 8);
    await api.progressCompetitive();
    assert.equal(round.currentDay, 9);
    assert.equal(state.hearts, 7);
  });

  it("does not rewind the review day when a slower grace close finishes last", async function () {
    const { api, round, holdNextReset } = fixture({ now: "2026-12-10T00:00:00Z", openPhaseEndedAt: Date.parse("2026-12-09T00:00:00Z") });
    const { started, release } = holdNextReset();
    const slow = api.progressCompetitive();
    await started;
    await api.progressCompetitive();
    await api.accountCompetitiveRounds();
    release();
    await slow;
    await api.accountCompetitiveRounds();
    assert.equal(round.currentDay, 10);
    assert.equal(round.remainingReviewDays, 3);
  });

  it("distinguishes an on-time match written during review from a late match", function () {
    const { isRoundPlayable, isRoundScoreable, getRoundNextEvent } = actualRequire("./competitiveTiming");
    const graceStart = Date.parse("2026-12-09T00:00:00Z");
    const cutoff = Date.parse("2026-12-10T00:00:00Z");
    const { round } = fixture({ now: "2026-12-09T13:00:00Z", openPhaseEndedAt: graceStart });
    assert.equal(getRoundNextEvent(round, graceStart - 1).type, "graceStart");
    assert.equal(getRoundNextEvent(round, graceStart).type, "graceEnd");
    assert.equal(isRoundPlayable(round, cutoff), false);
    round.completed = true;
    assert.equal(isRoundScoreable(round, cutoff - 1), true);
    assert.equal(isRoundScoreable(round, cutoff), false);
    round.accounted = true;
    assert.equal(isRoundScoreable(round, cutoff - 1), false);
  });
});
