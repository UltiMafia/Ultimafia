const models = require("../db/models");
const redis = require("./redis");
const shortid = require("shortid");
const routeUtils = require("../routes/utils");
const constants = require("../data/constants");
const { competitiveSettings, roundSettings } = require("./competitiveSettings");
const { UTC_DAY_MS, getGraceEnd } = require("./competitiveTiming");

// SEE: https://docs.google.com/document/d/1amLZWVBKyalKh7KalYpCDgZSmmNmBy1-BIASOj9GnFA
// v1: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1], used in seasons 1 and 2
// v2: proposed to make it more possible to climb up after a round is determined
const POINTS_TABLE = [20, 18, 16, 14, 12, 10, 9, 8, 7, 6, 3, 3, 3, 3, 3]

async function getMaxRoundFortune(seasonNumber, roundNumber) {
  const result = await models.CompetitiveGameCompletion.aggregate([
    {
      $match: {
        season: seasonNumber,
        round: roundNumber,
        valid: true,
      },
    },
    {
      $group: {
        _id: "$userId",
        total: { $sum: "$points" },
      },
    },
    {
      $group: {
        _id: null,
        maxFortune: { $max: "$total" },
      },
    },
  ]);

  return result[0]?.maxFortune ?? 0;
}

async function getFortuneCrossedAt(seasonNumber, roundNumber, finishLine) {
  if ((await getMaxRoundFortune(seasonNumber, roundNumber)) < finishLine) {
    return null;
  }
  // Use gameplay end times, not when an asynchronous write or poll saw the scores.
  const result = await models.CompetitiveGameCompletion.aggregate([
    { $match: { season: seasonNumber, round: roundNumber, valid: true } },
    { $lookup: {
      from: "games", localField: "game", foreignField: "_id", as: "match",
      pipeline: [{ $project: { endTime: 1 } }],
    } },
    { $unwind: "$match" },
    { $project: { userId: 1, points: 1, endedAt: "$match.endTime" } },
    { $match: { endedAt: { $type: "number" } } },
    { $setWindowFields: {
      partitionBy: "$userId",
      sortBy: { endedAt: 1, _id: 1 },
      output: { total: { $sum: "$points", window: { documents: ["unbounded", "current"] } } },
    } },
    { $match: { total: { $gte: finishLine } } },
    { $group: { _id: null, crossedAt: { $min: "$endedAt" } } },
  ]);
  return result[0]?.crossedAt ?? null;
}

async function endGracePeriod(round, seasonNumber, graceEndsAt) {
  const reviewDay = Math.ceil((graceEndsAt - Date.parse(round.startDate)) / UTC_DAY_MS);
  console.log(`[progressCompetitive]: Grace period ended, resetting gold hearts`);
  await models.User.updateMany({}, { $set: { goldHearts: 0 } }).exec();
  await redis.invalidateAllCachedUsers();
  await models.CompetitiveRound.updateOne(
    { _id: round._id, completed: false, openPhaseEndedAt: round.openPhaseEndedAt },
    {
      $set: {
        completed: true,
        dateCompleted: new Date(graceEndsAt).toISOString().split("T")[0],
        currentDay: Math.max(round.currentDay, reviewDay),
      },
    }
  ).exec();
  await redis.invalidateCompRoundCache(seasonNumber, round.number);
}

async function checkFortuneHammerAndEndOpenPhase(seasonNumber, round, matchEndedAt) {
  if (round.completed || round.currentDay < 1 || round.finishLinePoints === null) return false;
  if (round.openPhaseEndedAt && (
    matchEndedAt == null || matchEndedAt >= round.openPhaseEndedAt
  )) return false;

  const crossedAt = await getFortuneCrossedAt(
    seasonNumber, round.number, round.finishLinePoints ?? constants.competitiveRoundFortuneHammer
  );
  if (crossedAt === null) return false;
  // A delayed poll cannot close the round on a midnight before the match ended.
  const graceStartsAt = round.finishAtNextDay === false
    ? crossedAt
    : (Math.floor(crossedAt / UTC_DAY_MS) + 1) * UTC_DAY_MS;
  const result = await models.CompetitiveRound.updateOne(
    {
      _id: round._id,
      completed: false,
      // A settings edit may have disabled or changed the threshold during aggregation.
      finishLinePoints: round.finishLinePoints ?? { $exists: false },
      finishAtNextDay: round.finishAtNextDay ?? { $exists: false },
      $or: [{ openPhaseEndedAt: null }, { openPhaseEndedAt: { $gt: graceStartsAt } }],
    },
    { $set: { openPhaseEndedAt: graceStartsAt } }
  ).exec();
  if (!result.modifiedCount) return false;
  console.log(
    `[progressCompetitive]: Fortune hammer reached in season ${seasonNumber} round ${round.number}; grace starts ${new Date(graceStartsAt).toISOString()}`
  );
  await redis.invalidateCompRoundCache(seasonNumber, round.number);
  return true;
}

async function progressCompetitive() {
  // Get the current season, if any
  const currentSeason = await models.CompetitiveSeason.findOne({
    completed: false,
  })
    .sort({ number: -1 })
    .lean();

  // Nothing to do if there's no active season
  if (!currentSeason) {
    return;
  }

  const seasonNumber = currentSeason.number;
  const settings = competitiveSettings(currentSeason);
  console.log(`[progressCompetitive]: Checking season ${seasonNumber}`);

  // Get the current round, if any
  const currentRound = await models.CompetitiveRound.findOne({
    season: seasonNumber,
    number: currentSeason.currentRound,
  })
    .sort({ number: -1 })
    .lean();

  if (!currentRound) {
    // If this season lacks a round record for the current round, then schedule and create it
    console.log(
      `[progressCompetitive]: Starting season ${seasonNumber} round ${currentSeason.currentRound}`
    );

    const now = new Date();
    let startDateNew = new Date();
    if (currentSeason.currentRound !== 1 &&
        (settings.breakDays !== null || settings.roundIntervalDays !== null)) {
      let earliest = now.getTime() + (settings.breakDays ?? 0) * UTC_DAY_MS;
      if (settings.roundIntervalDays !== null) {
        const previous = await models.CompetitiveRound.findOne({
          season: seasonNumber, number: currentSeason.currentRound - 1,
        }).select("startDate").lean();
        if (previous) earliest = Math.max(
          earliest, Date.parse(previous.startDate) + settings.roundIntervalDays * UTC_DAY_MS
        );
      }
      startDateNew = new Date(earliest);
    } else if (currentSeason.currentRound !== 1) {
      const startDayOfWeek = new Date(currentSeason.startDate).getUTCDay();
      const endDayOfWeek = now.getUTCDay();

      // The plus seven is only for preventing modulo of a negative number
      const daysUntilNextRound =
        startDayOfWeek > endDayOfWeek
          ? (startDayOfWeek - endDayOfWeek) % 7
          : (startDayOfWeek + 7 - endDayOfWeek) % 7;
      startDateNew = new Date(now);
      startDateNew.setUTCDate(now.getUTCDate() + daysUntilNextRound);
    } else {
      // For the very first round, set the start date to the start date of the season
      const seasonStartDate = new Date(currentSeason.startDate);
      startDateNew = new Date(seasonStartDate);
      startDateNew.setUTCDate(seasonStartDate.getUTCDate());
    }

    const startDate = startDateNew.toISOString().split("T")[0];
    const round = new models.CompetitiveRound({
      season: seasonNumber,
      number: currentSeason.currentRound,
      startDate,
      ...roundSettings(currentSeason, startDate),
    });
    const newDocument = await round.save();

    // Append the round to the season for easy lookup
    await models.CompetitiveSeason.updateOne(
      { number: seasonNumber },
      {
        $set: { currentRound: currentSeason.currentRound },
        $push: { rounds: newDocument._id },
      }
    );

    console.log(`[progressCompetitive]: Setting everyone's gold hearts to 0`);
    await models.User.updateMany({}, { $set: { goldHearts: 0 } }).exec();
    await redis.invalidateAllCachedUsers();
  } else if (!currentRound.completed) {
    const now = Date.now();
    // Claim an expired optional clock before granting or resetting anything.
    // Restart compares the same deadline and phase, so only one can win.
    if (currentRound.clockEndsAt && now >= currentRound.clockEndsAt &&
        (!currentRound.openPhaseEndedAt || currentRound.openPhaseEndedAt > currentRound.clockEndsAt)) {
      const closed = await models.CompetitiveRound.updateOne(
        {
          _id: currentRound._id, completed: false,
          currentDay: currentRound.currentDay, clockEndsAt: currentRound.clockEndsAt,
          openPhaseEndedAt: currentRound.openPhaseEndedAt,
        },
        { $set: { openPhaseEndedAt: currentRound.clockEndsAt } }
      ).exec();
      if (!closed.modifiedCount) return;
      currentRound.openPhaseEndedAt = currentRound.clockEndsAt;
      await redis.invalidateCompRoundCache(seasonNumber, currentRound.number);
    }
    if (currentRound.openPhaseEndedAt && now >= currentRound.openPhaseEndedAt) {
      const graceEndsAt = getGraceEnd(currentRound);
      if (!currentSeason.paused && now >= graceEndsAt) {
        await endGracePeriod(currentRound, seasonNumber, graceEndsAt);
      }
      return;
    }

    const day = Math.floor((now - Date.parse(currentRound.startDate)) / UTC_DAY_MS) + 1;
    const grantAt = Math.floor(now / UTC_DAY_MS) * UTC_DAY_MS;
    if (!currentSeason.paused) {
      if (day > currentRound.currentDay && (
        now - grantAt < 1000 ||
        await redis.hasPendingCompetitiveResults(seasonNumber, currentRound.number, grantAt)
      )) return;
      // Check after pending writes clear: the just-saved game can make this
      // the grace day, and a grace day must not grant any new hearts.
      if (await checkFortuneHammerAndEndOpenPhase(seasonNumber, currentRound)) return;
    }
    if (day <= currentRound.currentDay) return;

    if (!currentSeason.paused) {
      // Reserve the grant against this clock snapshot. A retry can reuse its
      // reservation after a partial grant, but Restart cannot race that write.
      const claimed = await models.CompetitiveRound.updateOne(
        {
          _id: currentRound._id, completed: false, currentDay: currentRound.currentDay,
          clockEndsAt: currentRound.clockEndsAt ?? null,
          openPhaseEndedAt: currentRound.openPhaseEndedAt,
        },
        { $set: { heartGrantPendingAt: grantAt } }
      ).exec();
      if (!claimed.matchedCount) return;
      // Match each account at most once per UTC day, even after a partial write
      // or if the round-day update fails and the next tick retries the grant.
      await models.User.updateMany(
        { $or: [
          { competitiveHeartGrantAt: { $exists: false } },
          { competitiveHeartGrantAt: { $lt: grantAt } },
        ] },
        {
          $inc: { goldHearts: settings.dailyHearts },
          $set: { competitiveHeartGrantAt: grantAt },
        }
      ).exec();
      await redis.invalidateAllCachedUsers();
    }
    await models.CompetitiveRound.updateOne(
      {
        _id: currentRound._id, completed: false, currentDay: currentRound.currentDay,
        clockEndsAt: currentRound.clockEndsAt ?? null,
      },
      { $set: { currentDay: day, heartGrantPendingAt: null } }
    ).exec();
    await redis.invalidateCompRoundCache(seasonNumber, currentRound.number);
  }
}

async function awardRoundTrophy(seasonNumber, roundNumber, userId) {
  const trophyName = `Season ${seasonNumber} Round ${roundNumber} Winner`;
  const trophyType = "crown";

  // Verify user exists
  const user = await models.User.findOne({
    id: userId,
    deleted: false,
  }).select("_id id name");

  if (!user) {
    console.log(`[awardRoundTrophy]: User ${userId} not found, skipping trophy award`);
    return;
  }

  // Check if user already has this trophy (to avoid duplicates)
  const existingTrophy = await models.Trophy.findOne({
    ownerId: userId,
    name: trophyName,
    revoked: false,
  });

  if (existingTrophy) {
    console.log(`[awardRoundTrophy]: User ${userId} already has trophy "${trophyName}", skipping`);
    return;
  }

  // Create and save the trophy
  const trophy = new models.Trophy({
    id: shortid.generate(),
    name: trophyName,
    ownerId: userId,
    owner: user._id,
    type: trophyType,
    createdBy: "system", // System-awarded trophy
  });
  await trophy.save();

  console.log(
    `[awardRoundTrophy]: Awarded ${trophyType} trophy "${trophyName}" to ${user.name} (${userId})`
  );

  // Send notification to the winner
  await routeUtils.createNotification(
    {
      content: `Congratulations! You won 1st place in Season ${seasonNumber} Round ${roundNumber} and earned a ${trophyType} trophy!`,
      icon: "fas fa-trophy",
      link: `/user/${userId}`,
    },
    [userId]
  );
}

async function confirmStandings(seasonNumber, roundNumber) {
  const season = await models.CompetitiveSeason.findOne({
    number: seasonNumber,
  })
    .select("numRounds")
    .lean();

  const awardRoundCrownTrophy = season?.numRounds !== 1;

  const roundInfo = await redis.getCompRoundInfo(
    seasonNumber,
    roundNumber,
    false
  );

  for (const roundStanding of roundInfo.standings) {
    const { userId, ranking, points } = roundStanding;
    const championshipPoints = POINTS_TABLE[ranking] ?? 0;
    const standingKey = { userId, season: seasonNumber };
    // Account for this round once even if a later trophy or participant write
    // fails and the periodic job has to retry the whole finalization.
    await models.CompetitiveSeasonStanding.updateOne(
      standingKey, { $setOnInsert: standingKey }, { upsert: true }
    ).exec();
    await models.CompetitiveSeasonStanding.updateOne(
      { ...standingKey, accountedRounds: { $ne: roundNumber } },
      {
        $inc: { points: championshipPoints, tiebreakerPoints: points },
        $addToSet: { accountedRounds: roundNumber },
      }
    ).exec();
    const roundKey = `${seasonNumber}:${roundNumber}`;
    await models.User.updateOne(
      { id: userId, lastCompetitivePrestigeRound: { $ne: roundKey } },
      {
        $inc: { championshipPoints },
        $set: { lastCompetitivePrestigeRound: roundKey },
      }
    ).exec();

    // Single-round seasons award gold/silver/bronze at endSeason instead.
    if (ranking === 0 && awardRoundCrownTrophy) {
      await awardRoundTrophy(seasonNumber, roundNumber, userId);
    }
  }
}

async function endSeason(seasonNumber) {
  console.log(`[endSeason]: Ending season ${seasonNumber}`);

  // Get the top 3 standings for the season
  // Sort by points (descending), then by tiebreakerPoints (descending)
  const topStandings = await models.CompetitiveSeasonStanding.find({
    season: seasonNumber,
  })
    .sort({ points: -1, tiebreakerPoints: -1 })
    .limit(3)
    .lean();

  if (topStandings.length === 0) {
    console.log(`[endSeason]: No standings found for season ${seasonNumber}`);
    // Still mark the season as completed
    await models.CompetitiveSeason.updateOne(
      { number: seasonNumber },
      {
        $set: {
          completed: true,
        },
      }
    ).exec();
    return;
  }

  // Award trophies to top 3
  const trophyTypes = ["gold", "silver", "bronze"];
  const trophyNames = [
    `Season ${seasonNumber} Champion`,
    `Season ${seasonNumber} Runner-Up`,
    `Season ${seasonNumber} Third Place`,
  ];

  const winners = [];

  for (let i = 0; i < Math.min(topStandings.length, 3); i++) {
    const standing = topStandings[i];
    const userId = standing.userId;
    const trophyType = trophyTypes[i];
    const trophyName = trophyNames[i];

    // Verify user exists
    const user = await models.User.findOne({
      id: userId,
      deleted: false,
    }).select("_id id name");

    if (!user) {
      console.log(
        `[endSeason]: User ${userId} not found, skipping trophy award`
      );
      continue;
    }

    // Check if user already has this trophy (to avoid duplicates)
    const existingTrophy = await models.Trophy.findOne({
      ownerId: userId,
      name: trophyName,
      revoked: false,
    });

    if (existingTrophy) {
      console.log(
        `[endSeason]: User ${userId} already has trophy "${trophyName}", skipping`
      );
      winners.push({
        userId: userId,
        name: user.name,
        position: i + 1,
        points: standing.points,
        tiebreakerPoints: standing.tiebreakerPoints,
      });
      continue;
    }

    // Create and save the trophy
    const trophy = new models.Trophy({
      id: shortid.generate(),
      name: trophyName,
      ownerId: userId,
      owner: user._id,
      type: trophyType,
      createdBy: "system", // System-awarded trophy
    });
    await trophy.save();

    console.log(
      `[endSeason]: Awarded ${trophyType} trophy "${trophyName}" to ${user.name} (${userId})`
    );

    // Send notification to the winner
    await routeUtils.createNotification(
      {
        content: `Congratulations! You won ${
          i === 0 ? "1st" : i === 1 ? "2nd" : "3rd"
        } place in Season ${seasonNumber} and earned a ${trophyType} trophy!`,
        icon: "fas fa-trophy",
        link: `/user/${userId}`,
      },
      [userId]
    );

    winners.push({
      userId: userId,
      name: user.name,
      position: i + 1,
      points: standing.points,
      tiebreakerPoints: standing.tiebreakerPoints,
      trophyType: trophyType,
    });
  }

  // Mark the season as completed
  await models.CompetitiveSeason.updateOne(
    { number: seasonNumber },
    {
      $set: {
        completed: true,
      },
    }
  ).exec();

  console.log(
    `[endSeason]: Season ${seasonNumber} completed. Winners: ${winners
      .map(
        (w) =>
          `${w.name} (${w.position}${
            w.position === 1 ? "st" : w.position === 2 ? "nd" : "rd"
          })`
      )
      .join(", ")}`
  );

  console.log(`[endSeason]: Setting everyone's gold hearts to 0`);
  await models.User.updateMany({}, { $set: { goldHearts: 0 } }).exec();
  await redis.invalidateAllCachedUsers();
}

async function accountCompetitiveRounds() {
  // Get the current season, if any
  const currentSeason = await models.CompetitiveSeason.findOne({
    completed: false,
  })
    .sort({ number: -1 })
    .lean();

  // Nothing to do if there's no active season
  if (!currentSeason) {
    return;
  }

  const seasonNumber = currentSeason.number;
  console.log(`[accountCompetitiveRounds]: Checking season ${seasonNumber}`);

  // Get the current round, if any. Note the "accounted: false" filter
  const currentRound = await models.CompetitiveRound.findOne({
    season: seasonNumber,
    completed: true,
    accounted: false,
  })
    .sort({ number: -1 })
    .lean();

  // Nothing to do if there's no rounds in review
  if (!currentRound) {
    return;
  }

  if (!currentSeason.paused) {
    const now = Date.now();
    const startDate = new Date(currentRound.startDate);
    let endOfRoundDay = new Date(startDate);

    // Check to see if the round's current day has ended
    endOfRoundDay.setUTCDate(startDate.getUTCDate() + currentRound.currentDay);
    if (now >= endOfRoundDay) {
      // Check to see if the round is still in review
      if (currentRound.remainingReviewDays > 0) {
        // If so, progress the day by one
        console.log(
          `[progressCompetitive]: Starting season ${seasonNumber} round ${
            currentRound.number
          } day ${currentRound.currentDay + 1}`
        );

        await models.CompetitiveRound.updateOne(
          { _id: currentRound._id, currentDay: currentRound.currentDay, accounted: false },
          {
            $inc: {
              currentDay: 1,
              remainingReviewDays: -1,
            },
          }
        ).exec();
      } else {
        console.log(
          `[progressCompetitive]: Ending season ${seasonNumber} round ${currentRound.number}`
        );

        await confirmStandings(seasonNumber, currentRound.number);

        const roundNumberNew = currentRound.number + 1;
        if (roundNumberNew <= currentSeason.numRounds) {
          // Now that this round is fully done, increment the season's round counter
          await models.CompetitiveSeason.updateOne(
            { number: seasonNumber, currentRound: currentRound.number },
            { $set: { currentRound: roundNumberNew } }
          ).exec();
        } else {
          // All rounds are complete, end the season
          await endSeason(seasonNumber);
        }
        await models.CompetitiveRound.updateOne(
          { _id: currentRound._id, accounted: false },
          { $set: { accounted: true } }
        ).exec();
        await redis.invalidateCompRoundCache(seasonNumber, currentRound.number);
      }
    } else {
      // Nothing to do, we are still on the same round's day
      return;
    }
  }
}

module.exports = {
  POINTS_TABLE,
  progressCompetitive,
  accountCompetitiveRounds,
  endSeason,
  checkFortuneHammerAndEndOpenPhase,
};