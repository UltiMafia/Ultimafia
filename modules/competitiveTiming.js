const { competitiveHeartGracePeriodMillis } = require("../data/constants");

const UTC_DAY_MS = 24 * 60 * 60 * 1000;

function graceStart(round) {
  const { clockEndsAt, openPhaseEndedAt } = round;
  if (!clockEndsAt) return openPhaseEndedAt;
  return openPhaseEndedAt ? Math.min(clockEndsAt, openPhaseEndedAt) : clockEndsAt;
}

function getGraceEnd(round) {
  const start = graceStart(round);
  const duration = round.graceHours == null
    ? competitiveHeartGracePeriodMillis
    : round.graceHours * 3600000;
  return start ? start + duration : null;
}

function isRoundPlayable(round, now = Date.now()) {
  if (!round || round.completed || round.currentDay < 1) return false;
  const graceEnd = getGraceEnd(round);
  return graceEnd === null || now < graceEnd;
}

function isRoundScoreable(round, endedAt) {
  if (!round || round.accounted || !Number.isFinite(endedAt)) return false;
  if (endedAt < Date.parse(round.startDate)) return false;
  const graceEnd = getGraceEnd(round);
  return graceEnd === null ? !round.completed : endedAt < graceEnd;
}

function getRoundNextEvent(round, now = Date.now()) {
  if (!round || round.accounted) return null;
  const start = Date.parse(round.startDate);
  if (round.completed) {
    return {
      type: "account",
      date: new Date(start + (round.currentDay + round.remainingReviewDays) * UTC_DAY_MS),
    };
  }
  if (round.currentDay < 1) return { type: "start", date: new Date(start) };
  const cutoff = graceStart(round);
  if (!cutoff) return null;
  if (now < cutoff) {
    return { type: "graceStart", date: new Date(cutoff) };
  }
  return { type: "graceEnd", date: new Date(getGraceEnd(round)) };
}

module.exports = { UTC_DAY_MS, getGraceEnd, getRoundNextEvent, isRoundPlayable, isRoundScoreable };
