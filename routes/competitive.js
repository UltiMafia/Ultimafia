const express = require("express");
const router = express.Router();
const shortid = require("shortid");
const Random = require("../lib/Random");
const models = require("../db/models");
const redis = require("../modules/redis");
const mongo = require("mongodb");
const ObjectID = mongo.ObjectID;
const routeUtils = require("./utils");
const logger = require("../modules/logging")("(competitive)");
const errors = require("../lib/errors");
const { getRoundNextEvent, UTC_DAY_MS } = require("../modules/competitiveTiming");
const competitiveFortune = require("../modules/competitiveFortune");

// Public read: the same threshold is shown to players and in the mod panel.
router.get("/fortuneRequirement", async function (req, res) {
  try {
    res.set("Cache-Control", "no-store");
    res.json({
      requirement: await competitiveFortune.getRequirement(),
      maxRequirement: competitiveFortune.MAX_REQUIREMENT,
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load the competitive fortune requirement.");
  }
});

router.post("/fortuneRequirement", async function (req, res) {
  try {
    const userId = await routeUtils.verifyLoggedIn(req, true);
    if (!userId) return errors.unauthorized(res, "Not logged in");
    if (!(await routeUtils.verifyPermission(res, userId, "manageCompetitive")))
      return;

    const { requirement } = req.body || {};
    if (!(await competitiveFortune.setRequirement(requirement))) {
      return errors.badRequest(
        res,
        `Enter a whole number from 0 to ${competitiveFortune.MAX_REQUIREMENT} (0 disables the requirement).`
      );
    }

    // Deliberately not listed in the public mod log allowlist.
    await routeUtils
      .createModAction(userId, "Set Competitive Fortune Requirement", [
        String(requirement),
      ])
      .catch((e) => logger.error(e));
    res.json({ requirement });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not save the competitive fortune requirement.");
  }
});

const { competitiveSettings, roundSettings } = require("../modules/competitiveSettings");

const iso8601DateRegex = /^\d{4}-\d{2}-\d{2}$/;

// Create a new season
router.post("/create", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);

    if (!(await routeUtils.verifyPermission(res, userId, "manageCompetitive")))
      return;

    const startDate = req.body.startDate;
    const numRounds = Number.parseInt(req.body.numRounds || "12");
    const setupsPerRound = Number.parseInt(req.body.setupsPerRound || "2");

    const latestSeason = await models.CompetitiveSeason.findOne({})
      .sort({ number: -1 })
      .lean();

    // Determine new season number
    let seasonNumber = 1;
    if (latestSeason && !latestSeason.completed) {
      res.status(400);
      res.send("A competitive season is already in progress.");
      return;
    } else if (latestSeason) {
      seasonNumber = latestSeason.number + 1;
    } else {
      // This is the first season
    }

    // Validate inputs before conversion
    if (!startDate || startDate.trim() === "") {
      res.status(400);
      res.send("A start date must be provided.");
      return;
    }
    if (!iso8601DateRegex.test(startDate)) {
      res.status(400);
      res.send("The start date must conform to a YYYY-MM-DD format.");
      return;
    }
    const _startDate = new Date(startDate);
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    if (_startDate < tomorrow) {
      res.status(400);
      res.send("The start date must be at least one day in the future.");
      return;
    }

    const setups = await models.Setup.find({ competitive: true })
      .select("_id factionRatings")
      .lean();

    if (setups.length === 0) {
      res.status(400);
      res.send(
        "There are no competitive setups. Use Competitive Approve mod command to select setups for the season. "
      );
      return;
    }

    let setupIds = setups.map((setup) => ObjectID(setup._id));

    // Repeat setups as many times as necessary to meet the numRounds*setupsPerRound count
    // Then slice them up into chunks of setupsPerRound
    let setupOrder = [];
    for (let roundNumber = 0; roundNumber < numRounds; roundNumber++) {
      let roundSetups = [];
      for (let i = 0; i < setupsPerRound; i++) {
        const setupNumber = roundNumber * setupsPerRound + i;
        roundSetups.push(setupNumber % setupIds.length);
      }
      setupOrder.push(roundSetups);
    }

    // Create the season only - in periodic.js progressCompetitive we will manage the rounds
    const season = new models.CompetitiveSeason({
      number: seasonNumber,
      startDate: startDate,
      setups: setupIds,
      setupOrder: setupOrder,
      numRounds: numRounds,
    });

    await season.save();

    // Create mod action
    routeUtils.createModAction(userId, "Create Competitive Season", [
      startDate,
      numRounds,
      setupsPerRound,
    ]);

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Error creating season. Please try again.");
  }
});

router.post("/pause", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);

    if (!(await routeUtils.verifyPermission(res, userId, "manageCompetitive")))
      return;

    const latestSeason = await models.CompetitiveSeason.findOne({})
      .sort({ number: -1 })
      .lean();

    if (!latestSeason || latestSeason.completed) {
      res.status(400);
      res.send("There is no season in progress.");
      return;
    }

    const newPauseState = !latestSeason.paused;

    await models.CompetitiveSeason.updateOne(
      { _id: ObjectID(latestSeason._id) },
      {
        $set: {
          paused: newPauseState,
        },
      }
    );

    // Create mod action
    routeUtils.createModAction(userId, "Toggle Competitive Season Pause", []);

    res.send(newPauseState);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Error toggling pause for season. Please try again.");
  }
});

// Explicit controls avoid turning a repeated Play/Pause request into its opposite.
const settingMinimums = {
  openDays: 1,
  reviewDays: 0,
  dailyHearts: 0,
  finishLinePoints: 1,
  graceHours: 0,
  breakDays: 0,
  roundIntervalDays: 1,
};
// null turns these off: no finish line, or the old weekly round start.
const nullableSettings = ["openDays", "finishLinePoints", "breakDays", "roundIntervalDays"];
const MAX_SETTING_DAYS = 366;

function validSetting(name, value) {
  if (name === "finishAtNextDay") return typeof value === "boolean";
  if (!Object.prototype.hasOwnProperty.call(settingMinimums, name)) return false;
  if (value === null) return nullableSettings.includes(name);
  if (!Number.isSafeInteger(value) || value < settingMinimums[name]) return false;
  if (name.endsWith("Days")) return value <= MAX_SETTING_DAYS;
  if (name === "graceHours") return value <= MAX_SETTING_DAYS * 24;
  return true;
}

router.post("/controls", async function (req, res) {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, userId, "manageCompetitive"))) return;

    const { seasonNumber, paused, settings } = req.body;
    if (
      !Number.isSafeInteger(seasonNumber) ||
      seasonNumber < 1 ||
      (paused !== undefined && typeof paused !== "boolean") ||
      (settings !== undefined &&
        (!settings || typeof settings !== "object" || Array.isArray(settings)))
    ) {
      return res.status(400).send("Invalid competitive controls.");
    }

    const changes = {};
    if (paused !== undefined) changes.paused = paused;
    for (const [name, value] of Object.entries(settings || {})) {
      if (!validSetting(name, value)) {
        return res.status(400).send(`Invalid value for ${name}.`);
      }
      changes[name] = value;
    }
    if (!Object.keys(changes).length) {
      return res.status(400).send("No changes supplied.");
    }

    // A season must have at least one way to finish. Always submit both
    // settings together when disabling either condition.
    if ((changes.finishLinePoints === null && !changes.openDays) ||
        (changes.openDays === null && !changes.finishLinePoints)) {
      return res.status(400).send("Set open days or a finish line.");
    }
    const season = await models.CompetitiveSeason.findOneAndUpdate(
      { number: seasonNumber, completed: false },
      { $set: changes },
      { new: false }
    ).lean();
    if (!season) {
      return res.status(409).send("This season is no longer active. Refresh before changing controls.");
    }

    const saved = competitiveSettings({ ...season, ...changes });
    let roundChanged = false;
    if (settings) {
      const round = await models.CompetitiveRound.findOne({
        season: season.number, number: season.currentRound, completed: false,
      }).lean();
      if (round) {
        const rules = roundSettings({ ...season, ...changes }, round.startDate);
        const now = Date.now();
        const activeRules = { graceHours: rules.graceHours };
        const previous = competitiveSettings(round);
        if (rules.finishLinePoints !== previous.finishLinePoints ||
            rules.finishAtNextDay !== previous.finishAtNextDay) {
          // Recompute a pending cutoff from game end times on the next poll.
          activeRules.finishLinePoints = rules.finishLinePoints;
          activeRules.finishAtNextDay = rules.finishAtNextDay;
          activeRules.openPhaseEndedAt = null;
        }
        if (rules.finishLinePoints === null && !round.clockEndsAt) {
          activeRules.clockEndsAt = now + saved.openDays * UTC_DAY_MS;
        }
        // Never reopen a grace period or overwrite a concurrent Restart.
        if ((!round.openPhaseEndedAt || round.openPhaseEndedAt > now) &&
            (!round.clockEndsAt || round.clockEndsAt > now)) {
          const result = await models.CompetitiveRound.updateOne(
            {
              _id: round._id, completed: false, currentDay: round.currentDay,
              clockEndsAt: round.clockEndsAt ?? null, openPhaseEndedAt: round.openPhaseEndedAt,
            },
            { $set: round.currentDay === 0 ? rules : activeRules }
          );
          roundChanged = !result.matchedCount;
        }
      }
    }
    await redis.invalidateCompRoundCache(season.number, season.currentRound);
    await routeUtils.createModAction(userId, "Update Competitive Controls", [
      season.number,
      JSON.stringify({
        before: { paused: season.paused, ...competitiveSettings(season) },
        after: changes,
      }),
    ]);

    if (roundChanged)
      return res.status(409).send("Season saved. The round changed. Refresh and reapply its settings.");
    res.send({
      paused: changes.paused ?? season.paused,
      settings: saved,
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Error updating competitive controls. Please try again.");
  }
});

// Restart only the current round's open countdown. Scores, hearts, day numbers
// and the round's start date stay as they are.
router.post("/restartClock", async function (req, res) {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, userId, "manageCompetitive"))) return;

    const { seasonNumber, roundNumber, requestId } = req.body;
    if (
      !Number.isSafeInteger(seasonNumber) ||
      seasonNumber < 1 ||
      !Number.isSafeInteger(roundNumber) ||
      roundNumber < 1 ||
      typeof requestId !== "string" ||
      !/^[a-zA-Z0-9-]{16,80}$/.test(requestId)
    ) {
      return res.status(400).send("Invalid restart request.");
    }

    const season = await models.CompetitiveSeason.findOne({ number: seasonNumber }).lean();
    const round = await models.CompetitiveRound.findOne({
      season: seasonNumber,
      number: roundNumber,
    }).select("+clockRestarts").lean();

    // A retried request returns its first result instead of restarting again.
    const previousRestart = round?.clockRestarts?.find(
      (entry) => entry.requestId === requestId
    );
    if (previousRestart) {
      return res.send({ restartedAt: previousRestart.at, replay: true });
    }

    if (
      !season ||
      season.completed ||
      season.currentRound !== roundNumber ||
      !round ||
      round.completed ||
      round.accounted ||
      round.openPhaseEndedAt ||
      round.currentDay < 1
    ) {
      return res.status(409).send("Only the current open round's clock can be restarted. Refresh before retrying.");
    }

    const { openDays } = competitiveSettings(season);
    const now = Date.now();
    if (openDays === null) {
      return res.status(409).send("Save an open-day limit before restarting the clock.");
    }
    const after = { clockEndsAt: now + openDays * UTC_DAY_MS };

    // Only applies if the round hasn't moved on since it was read.
    const result = await models.CompetitiveRound.updateOne(
      {
        _id: round._id,
        currentDay: round.currentDay,
        completed: false,
        clockEndsAt: round.clockEndsAt ?? null,
        heartGrantPendingAt: null,
        openPhaseEndedAt: null,
        "clockRestarts.requestId": { $ne: requestId },
      },
      {
        $set: after,
        $push: { clockRestarts: { requestId, at: now, openDays } },
      }
    );
    if (result.matchedCount !== 1) {
      return res.status(409).send("The round changed while restarting. Refresh before retrying.");
    }

    await redis.invalidateCompRoundCache(seasonNumber, roundNumber);
    await routeUtils.createModAction(userId, "Restart Competitive Clock", [
      seasonNumber,
      roundNumber,
      JSON.stringify({
        before: { clockEndsAt: round.clockEndsAt ?? null },
        after,
      }),
    ]);

    res.send({ restartedAt: now, replay: false });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not restart the clock. Refresh before retrying.");
  }
});

// Adjust points for a specific user's competitive game completion
router.post("/adjustPoints", async function (req, res) {
  try {
    const modUserId = await routeUtils.verifyLoggedIn(req);

    if (
      !(await routeUtils.verifyPermission(res, modUserId, "manageCompetitive"))
    )
      return;

    const gameId = String(req.body.gameId || "").trim();
    const targetUserId = String(req.body.userId || "").trim();
    const deltaRaw = req.body.delta;
    const delta = Number(deltaRaw);

    if (!gameId) {
      res.status(400);
      res.send("Game ID is required.");
      return;
    }

    if (!targetUserId) {
      res.status(400);
      res.send("User ID is required.");
      return;
    }

    if (!Number.isFinite(delta) || delta === 0) {
      res.status(400);
      res.send("Delta must be a non-zero number.");
      return;
    }

    const game = await models.Game.findOne({ id: gameId }).select("_id").lean();

    if (!game) {
      res.status(404);
      res.send("Game not found.");
      return;
    }

    const completion = await models.CompetitiveGameCompletion.findOne({
      game: game._id,
      userId: targetUserId,
      valid: true,
    });

    if (!completion) {
      res.status(404);
      res.send(
        "No valid competitive game completion found for that game and user."
      );
      return;
    }

    completion.points = (completion.points || 0) + delta;
    await completion.save();

    await redis.invalidateCompRoundCache(completion.season, completion.round);

    routeUtils.createModAction(modUserId, "Adjust Competitive Points", [
      gameId,
      targetUserId,
      String(delta),
    ]);

    res.json({
      success: true,
      season: completion.season,
      round: completion.round,
      userId: completion.userId,
      gameId,
      updatedPoints: completion.points,
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Error adjusting competitive points. Please try again.");
  }
});

// Disqualify a user from a round (set their completions for that round to invalid)
router.post("/disqualify", async function (req, res) {
  try {
    var modUserId = await routeUtils.verifyLoggedIn(req);

    if (!(await routeUtils.verifyPermission(res, modUserId, "manageCompetitive")))
      return;

    const season = Number.parseInt(req.body.season, 10);
    const round = Number.parseInt(req.body.round, 10);
    const targetUserId = String(req.body.userId).trim();

    if (isNaN(season) || season < 1) {
      res.status(400);
      res.send("Season must be a positive number.");
      return;
    }
    if (isNaN(round) || round < 1) {
      res.status(400);
      res.send("Round must be a positive number.");
      return;
    }
    if (!targetUserId) {
      res.status(400);
      res.send("User ID is required.");
      return;
    }

    const result = await models.CompetitiveGameCompletion.updateMany(
      { season, round, userId: targetUserId },
      { $set: { valid: false } }
    );

    if (result.matchedCount === 0) {
      res.status(404);
      res.send(
        "No competitive game completions found for that season, round, and user."
      );
      return;
    }

    await redis.invalidateCompRoundCache(season, round);

    routeUtils.createModAction(modUserId, "Disqualify User", [
      season,
      round,
      targetUserId,
    ]);

    res.json({
      message: "User disqualified from round.",
      modifiedCount: result.modifiedCount,
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Error disqualifying user. Please try again.");
  }
});

// Get all seasons
router.get("/seasons", async function (req, res) {
  try {
    const seasons = await models.CompetitiveSeason.find({})
      .select("-_id -__v -setups")
      .populate([
        {
          path: "rounds",
          select: "-_id -__v",
        },
      ])
      .sort({ number: 1 })
      .lean();

    res.json(seasons.map((season) => ({
      ...season,
      rounds: season.rounds.map((round) => ({
        ...round,
        nextEvent: getRoundNextEvent(round),
      })),
    })));
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load seasons. Please refresh and try again.");
  }
});

router.get("/season/:seasonNumber", async function (req, res) {
  try {
    const seasonNumber = Number.parseInt(req.params.seasonNumber);

    let seasonInfo = {
      setups: [],
      standings: {},
      users: {},
    };

    const seasons = await models.CompetitiveSeason.find({
      number: seasonNumber,
    })
      .select("setups setupOrder")
      .populate([
        {
          path: "setups",
        },
      ])
      .lean();

    if (seasons.length === 0) {
      res.status(404);
      res.send("Could not find season.");
      return;
    }

    seasonInfo.setups = seasons[0].setups;
    seasonInfo.setupOrder = seasons[0].setupOrder;

    seasonInfo.standings = await models.CompetitiveSeasonStanding.find({
      season: seasonNumber,
      points: { $gt: 0 },
    })
      .select("-_id userId points tiebreakerPoints")
      .sort({
        points: -1,
        tiebreakerPoints: -1,
       })
      .limit(100)
      .lean();

    seasonInfo.standings = seasonInfo.standings.map((standing, index) => {
      return {
        ...standing,
        ranking: index,
      };
    });

    const usersBulk = await redis.getUserInfoBulk(seasonInfo.standings.map(s => s.userId));
    seasonInfo.users = seasonInfo.standings.reduce((accumulator, seasonStanding, i) => {
      return {
        ...accumulator,
        [seasonStanding.userId]: {
          points: seasonStanding.points,
          tiebreakerPoints: seasonStanding.tiebreakerPoints,
          user: usersBulk[seasonStanding.userId],
        },
      };
    }, {});

    res.json(seasonInfo);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load season. Please refresh and try again.");
  }
});

router.get("/roundInfo", async function (req, res) {
  try {
    const seasonNumber = req.query.seasonNumber
      ? Number.parseInt(req.query.seasonNumber)
      : null;
    const roundNumber = req.query.roundNumber
      ? Number.parseInt(req.query.roundNumber)
      : null;
    res.json(await redis.getCompRoundInfo(seasonNumber, roundNumber));
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load current round info. Please refresh and try again.");
  }
});

// Get current season data for management
router.get("/current", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);

    if (!(await routeUtils.verifyPermission(res, userId, "manageCompetitive")))
      return;

    const currentSeason = await models.CompetitiveSeason.findOne({
      completed: false,
    })
      .sort({ number: -1 })
      .select("setups setupOrder number numRounds paused currentRound openDays reviewDays dailyHearts finishLinePoints finishAtNextDay graceHours breakDays roundIntervalDays")
      .populate([
        {
          path: "setups",
        },
      ])
      .lean();

    if (!currentSeason) {
      res.status(404);
      res.send("No season in progress.");
      return;
    }

    // Ensure setups and setupOrder exist
    if (!currentSeason.setups || !Array.isArray(currentSeason.setups)) {
      errors.serverError(res, "Season has invalid setups data.");
      return;
    }

    if (!currentSeason.setupOrder || !Array.isArray(currentSeason.setupOrder)) {
      errors.serverError(res, "Season has invalid setupOrder data.");
      return;
    }

    res.json({
      seasonNumber: currentSeason.number,
      setups: currentSeason.setups,
      setupOrder: currentSeason.setupOrder,
      numRounds: currentSeason.numRounds,
      paused: currentSeason.paused,
      currentRound: currentSeason.currentRound,
      settings: competitiveSettings(currentSeason),
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load current season. Please refresh and try again.");
  }
});

// Add a setup to a round in the current season
router.post("/addSetup", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);

    if (!(await routeUtils.verifyPermission(res, userId, "manageCompetitive")))
      return;

    const setupId = req.body.setupId;
    const roundIndex = Number.parseInt(req.body.roundIndex);

    if (!setupId || typeof setupId !== "string") {
      res.status(400);
      res.send("Setup ID is required.");
      return;
    }

    if (
      roundIndex === undefined ||
      roundIndex === null ||
      isNaN(roundIndex) ||
      roundIndex < 0
    ) {
      res.status(400);
      res.send("Valid round index is required.");
      return;
    }

    // Get the setup and verify it's competitive-approved
    const setup = await models.Setup.findOne({ id: setupId })
      .select("_id competitive")
      .lean();

    if (!setup) {
      res.status(404);
      res.send("Setup not found.");
      return;
    }

    if (!setup.competitive) {
      res.status(400);
      res.send(
        "Setup is not competitive-approved. Use 'Toggle Competitive Setup' command to approve it first."
      );
      return;
    }

    const currentSeason = await models.CompetitiveSeason.findOne({
      completed: false,
    })
      .sort({ number: -1 })
      .lean();

    if (!currentSeason) {
      res.status(404);
      res.send("No season in progress.");
      return;
    }

    // Check if round index is valid
    if (roundIndex >= currentSeason.setupOrder.length) {
      res.status(400);
      res.send(
        `Round index ${roundIndex} is out of bounds. Season has ${currentSeason.setupOrder.length} rounds.`
      );
      return;
    }

    // Check if setup is already in the season's setups array
    const setupObjectId = ObjectID(setup._id);
    let existingIndex = -1;

    // Convert setups array to strings for comparison
    for (let i = 0; i < currentSeason.setups.length; i++) {
      if (String(currentSeason.setups[i]) === String(setupObjectId)) {
        existingIndex = i;
        break;
      }
    }

    let setupNumber;
    if (existingIndex >= 0) {
      // Setup already exists in the season, use its existing index
      setupNumber = existingIndex;
    } else {
      // Append the setup to the setups array
      await models.CompetitiveSeason.updateOne(
        { _id: ObjectID(currentSeason._id) },
        {
          $push: {
            setups: setupObjectId,
          },
        }
      );
      // The new index will be the current length
      setupNumber = currentSeason.setups.length;
    }

    // Add the setup number to the specified round
    const newSetupOrder = currentSeason.setupOrder.map((round) => [...round]);
    newSetupOrder[roundIndex].push(setupNumber);

    await models.CompetitiveSeason.updateOne(
      { _id: ObjectID(currentSeason._id) },
      {
        $set: {
          setupOrder: newSetupOrder,
        },
      }
    );

    // Create mod action
    routeUtils.createModAction(userId, "Add Setup to Season", [
      setupId,
      roundIndex + 1,
    ]);

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Error adding setup to season. Please try again.");
  }
});

// Update setup order for current season
router.post("/updateSetupOrder", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);

    if (!(await routeUtils.verifyPermission(res, userId, "manageCompetitive")))
      return;

    const setupOrder = req.body.setupOrder;

    if (!Array.isArray(setupOrder)) {
      res.status(400);
      res.send("setupOrder must be an array.");
      return;
    }

    // Validate that each element is an array of numbers
    for (let i = 0; i < setupOrder.length; i++) {
      if (!Array.isArray(setupOrder[i])) {
        res.status(400);
        res.send(`Round ${i + 1} must be an array.`);
        return;
      }
      for (let j = 0; j < setupOrder[i].length; j++) {
        if (typeof setupOrder[i][j] !== "number") {
          res.status(400);
          res.send(
            `Setup number at round ${i + 1}, position ${
              j + 1
            } must be a number.`
          );
          return;
        }
      }
    }

    const currentSeason = await models.CompetitiveSeason.findOne({
      completed: false,
    })
      .sort({ number: -1 })
      .lean();

    if (!currentSeason) {
      res.status(404);
      res.send("No season in progress.");
      return;
    }

    // Validate that all setup numbers reference valid indices in the setups array
    const maxSetupIndex = currentSeason.setups.length - 1;
    for (let i = 0; i < setupOrder.length; i++) {
      for (let j = 0; j < setupOrder[i].length; j++) {
        const setupNumber = setupOrder[i][j];
        if (setupNumber < 0 || setupNumber > maxSetupIndex) {
          res.status(400);
          res.send(
            `Invalid setup number ${setupNumber} at round ${i + 1}, position ${
              j + 1
            }. Must be between 0 and ${maxSetupIndex}.`
          );
          return;
        }
      }
    }

    await models.CompetitiveSeason.updateOne(
      { _id: ObjectID(currentSeason._id) },
      {
        $set: {
          setupOrder: setupOrder,
        },
      }
    );

    // Create mod action
    routeUtils.createModAction(userId, "Manage Competitive Season Setups", []);

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Error updating setup order. Please try again.");
  }
});

module.exports = router;
