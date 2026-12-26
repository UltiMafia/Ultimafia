const { UTC_DAY_MS } = require("./competitiveTiming");
const constants = require("../data/constants");

function competitiveSettings(season = {}) {
  return {
    openDays: season.openDays ?? null,
    reviewDays: season.reviewDays ?? constants.reviewDaysPerCompetitiveRound,
    dailyHearts: season.dailyHearts ?? constants.goldHeartsPerCompetitiveDay,
    // null turns off the finish line; open days still end the round.
    finishLinePoints:
      season.finishLinePoints === null
        ? null
        : season.finishLinePoints ?? constants.competitiveRoundFortuneHammer,
    finishAtNextDay: season.finishAtNextDay ?? true,
    graceHours:
      season.graceHours ?? constants.competitiveHeartGracePeriodMillis / 3600000,
    // null keeps the weekly start day; otherwise the next round starts this
    // many days after the previous one ends.
    breakDays: season.breakDays ?? null,
    roundIntervalDays: season.roundIntervalDays ?? null,
  };
}

function roundSettings(season, startDate) {
  const settings = competitiveSettings(season);
  return {
    remainingReviewDays: settings.reviewDays,
    clockEndsAt: settings.openDays === null
      ? null
      : Date.parse(startDate) + settings.openDays * UTC_DAY_MS,
    finishLinePoints: settings.finishLinePoints,
    finishAtNextDay: settings.finishAtNextDay,
    graceHours: settings.graceHours,
  };
}

module.exports = { competitiveSettings, roundSettings };
