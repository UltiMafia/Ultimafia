const tutorialStorylines = require("../Games/core/tutorial/storylines");
const tutorialSetup = require("../Games/core/tutorial/setup");
const express = require("express");
const constants = require("../data/constants");
const models = require("../db/models");
const routeUtils = require("./utils");
const gameListPaging = require("./gameListPaging");
const utils = require("../lib/Utils");
const redis = require("../modules/redis");
const gameLoadBalancer = require("../modules/gameLoadBalancer");
const { isRoundPlayable } = require("../modules/competitiveTiming");
const competitiveFortune = require("../modules/competitiveFortune");
const rehost = require("../modules/rehost");
const { defaultLobbyName, isCustomLobbyName } = require("../modules/lobbyName");
const { reviewPlayerSettings } = require("../modules/reviewPlayerSettings");
const blocks = require("../modules/blocks");
const logger = require("../modules/logging")(".");
const router = express.Router();

// Extra finished rows fetched per page so a repeated id can be dropped.
const FINISHED_DEDUPE_SLACK = 5;
const pendingLeaves = new Map();
const axios = require("axios");
const { devApiEnabled } = require("../modules/devApi/policy");
const errors = require("../lib/errors");
const { normalizeFingerprint } = require("../modules/fingerprintBan");
const { prepareFingerprint } = require("../modules/fingerprintRecords");
const { recordUserEvidence } = require("../modules/userEvidence");
const { isBlockedIP } = require("../modules/blockedIpRange");
const {
  guestsAllowedInGame,
  guestLimitMessage,
  checkGuestNetwork,
  guestNetworkBlockMessage,
} = require("../modules/guestPolicy");
const { normalizeMode, normalizeTeams } = require("../shared/bounceMaps");
const { resolveSelection } = require("../modules/bounceMap");

function parseFingerprintParam(value) {
  if (!value) return null;
  let raw = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }
  return raw && typeof raw === "object" ? raw : null;
}

const isTestingLobby = (lobby) => lobby == constants.testingLobby;
const canUseTesting = (userId) =>
  devApiEnabled() &&
  Boolean(userId) &&
  routeUtils.verifyPermission(userId, "devApi");

function alignPopulatedUsersWithSeats(seatIds, idMapJson, populatedUsers) {
  if (!seatIds?.length) return [];

  const userById = {};
  for (const user of populatedUsers || []) {
    if (user) userById[user.id] = user;
  }

  const seatIdToUserId = {};
  const idMap =
    typeof idMapJson === "string"
      ? JSON.parse(idMapJson || "{}")
      : idMapJson || {};
  for (const [userId, seatId] of Object.entries(idMap)) {
    seatIdToUserId[seatId] = userId;
  }

  return seatIds.map((seatId) => {
    const mappedUserId = seatIdToUserId[seatId];
    if (!mappedUserId) return null;
    return userById[mappedUserId] || null;
  });
}

async function enrichReviewUser(user) {
  if (!user) return null;

  const vanityUrl = await models.VanityUrl.findOne({
    userId: user.id,
  }).select("url -_id");

  return {
    ...user,
    settings: reviewPlayerSettings(user.settings),
    vanityUrl: vanityUrl?.url,
  };
}

async function userCanPlayCompetitive(userId) {
  const user = await redis.getUserInfo(userId);

  if (!user || user.goldHearts <= 0) {
    return "You cannot play competitive games because your Gold Hearts are depleted.";
  }

  return competitiveFortune.checkFortune(user.points);
}

// The Redis seat disappears before the account's permissions are restored.
// Serialize manual and automatic leaves through the end of that cleanup.
async function leaveCurrentGame(userId, gameId, postgameOnly) {
  while (pendingLeaves.has(userId)) {
    await pendingLeaves.get(userId);
    const current = await redis.inGame(userId);
    if (current !== gameId) return current;
  }
  if (!gameId) return redis.inGame(userId);

  const leaving = (async () => {
    if (postgameOnly) {
      if (!(await redis.gameExists(gameId))) return redis.leaveGame(userId, gameId);
      if ((await redis.getGameState(gameId)) !== "Postgame") return;
    }
    try {
      await gameLoadBalancer.leaveGame(userId, gameId);
    } catch (error) {
      if (postgameOnly) throw error;
      await redis.leaveGame(userId, gameId);
    }
  })();
  pendingLeaves.set(userId, leaving);
  try {
    await leaving;
  } finally {
    pendingLeaves.delete(userId);
  }
  return redis.inGame(userId);
}

router.get("/membership", async function (req, res) {
  res.set("Cache-Control", "no-store");
  try {
    const userId = await routeUtils.verifyLoggedIn(req, true);
    if (!userId) return res.send({ userId: null, gameId: null, perms: {} });

    const [gameId, permissions] = await Promise.all([
      redis.getActiveGameId(userId),
      redis.getUserPermissions(userId),
    ]);
    res.send({ userId, gameId, perms: permissions?.perms || {} });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not check game membership.");
  }
});

router.post("/leave", async function (req, res) {
  try {
    var userId;

    if (process.env.BOT_KEY && req.body.key === process.env.BOT_KEY) userId = req.body.userId;
    else userId = await routeUtils.verifyLoggedIn(req);

    const expectedGameId = req.body.gameId;
    if (expectedGameId != null && typeof expectedGameId !== "string") {
      return errors.badRequest(res, "Invalid game ID.");
    }
    const gameId = expectedGameId ?? (await redis.inGame(userId));
    await leaveCurrentGame(userId, gameId, false);

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not leave game. Please try again.");
  }
});

router.get("/mostPlayedRecently", async (req, res) => {
  try {
    const maxSetups = 5;
    const daysInterval = 7;

    const { lobby = "All" } = req.query;

    const matchfilter = {
      broken: { $exists: false },
      endTime: {
        $gt:
          new Date(new Date().setHours(0, 0, 0, 0)).getTime() -
          daysInterval * 24 * 60 * 60 * 1000,
      },
    };

    if (lobby && lobby !== "All") {
      matchfilter["lobby"] = lobby;
    }

    const games = await models.Game.aggregate([
      { $match: matchfilter },
      { $group: { _id: "$setup", count: { $sum: 1 } } },
      {
        $lookup: {
          from: "setups",
          localField: "_id",
          foreignField: "_id",
          as: "setupDetails",
        },
      },
      { $unwind: "$setupDetails" },
      { $sort: { count: -1, _id: 1 } },
      { $limit: maxSetups },
      {
        $lookup: {
          from: "games",
          pipeline: [
            {
              $match: {
                broken: { $exists: false },
                endTime: {
                  $gt:
                    new Date(new Date().setHours(0, 0, 0, 0)).getTime() -
                    daysInterval * 24 * 60 * 60 * 1000,
                },
              },
            },
            { $count: "totalCount" },
          ],
          as: "total",
        },
      },
      { $unwind: "$total" },
      {
        $addFields: {
          percentage: { $divide: ["$count", "$total.totalCount"] },
        },
      },
      { $project: { _id: 1, count: 1, percentage: 1, setupDetails: 1 } },
    ]);
    res.json(games);
  } catch (err) {
    logger.error(err);
    errors.serverError(res, "Failed to load recent games. Please refresh and try again.");
  }
});

const OPEN_COUNTS_TTL_MS = 3000;
const openCountsCache = { public: null, full: null };

function getCachedOpenCounts(canSeePrivate) {
  const key = canSeePrivate ? "full" : "public";
  const entry = openCountsCache[key];
  const now = Date.now();
  if (entry && entry.expires > now) return entry.promise;

  const promise = redis.getOpenGameCountsByLobby({ canSeePrivate });
  openCountsCache[key] = { promise, expires: now + OPEN_COUNTS_TTL_MS };
  promise.catch(() => {
    if (openCountsCache[key] && openCountsCache[key].promise === promise) {
      openCountsCache[key] = null;
    }
  });
  return promise;
}

router.get("/openCounts", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    const userId = await routeUtils.verifyLoggedIn(req, true);
    const canSeePrivate =
      userId && (await routeUtils.verifyPermission(userId, "breakGame"));
    const result = await getCachedOpenCounts(Boolean(canSeePrivate));
    res.send(result);
  } catch (e) {
    logger.error(e);
    res.send({ counts: {}, hasOpen: false, hasOpenUnranked: false });
  }
});

router.get("/list", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req, true);
    var start =
      (Math.max(1, Math.floor(Number(req.query.page)) || 1) - 1) *
      constants.lobbyPageSize;
    // With a page number, finished games are paged by offset. The `last` /
    // `first` cursor is only used by callers that send no page.
    var usePageOffset = req.query.page !== undefined;
    var listName = String(req.query.list).toLowerCase();
    var lobby = String(req.query.lobby || "All");
    var last = Number(req.query.last);
    var first = Number(req.query.first);
    var games = [];

    if (
      !routeUtils.validProp(lobby) ||
      (constants.lobbies.indexOf(lobby) == -1 &&
        lobby != "All" &&
        !isTestingLobby(lobby))
    ) {
      logger.error("Invalid lobby.");
      res.send([]);
      return;
    }

    if (isTestingLobby(lobby) && !(await canUseTesting(userId))) {
      res.send([]);
      return;
    }

    var end = start + constants.lobbyPageSize;

    const canSeePrivate =
      isTestingLobby(lobby) ||
      (userId && (await routeUtils.verifyPermission(userId, "breakGame")));

    if (listName == "all" || listName == "open") {
      var openGames = canSeePrivate
        ? await redis.getOpenGames()
        : await redis.getOpenPublicGames();
      // Old or interrupted lobbies can outlive their setup record. They have
      // nothing to render, so keep them out of the list and its sort.
      openGames = openGames.filter((game) => Boolean(game.settings && game.settings.setup));
      openGames.sort((a, b) => {
        return routeUtils.scoreGame(b) - routeUtils.scoreGame(a);
      });
      games = games.concat(openGames);
    }

    if (listName == "all" || listName == "in progress") {
      var inProgressGames = canSeePrivate
        ? await redis.getInProgressGames()
        : await redis.getInProgressPublicGames();
      inProgressGames = inProgressGames.filter((game) => Boolean(game.settings && game.settings.setup));
      inProgressGames.sort((a, b) => b.startTime - a.startTime);
      games = games.concat(inProgressGames);
    }

    if (lobby != "All") games = games.filter((game) => game.lobby == lobby);
    else games = games.filter((game) => !isTestingLobby(game.lobby));

    // Hide lobbies hosted by someone the caller has an approved game block
    // with (either way). A plain block only stops communication.
    if (userId) {
      const hidden = await blocks.gameBlockedIds(userId);
      if (hidden.size) games = games.filter((g) => !hidden.has(g.hostId));
    }

    // Script-only tutorials have no lobby setup document and are never
    // browseable, even with permission to see other private games.
    games = games.filter((game) => !game.settings.tutorial && game.settings.setup !== tutorialSetup.id);
    var liveCount = games.length;
    games = games.slice(start, end);

    const setupIds = [
      ...new Set(games.map((g) => g.settings.setup).filter(Boolean)),
    ];
    const setupDocs = setupIds.length
      ? await models.Setup.find({ id: { $in: setupIds } }).select(
          "id gameType name roles closed gameSettings useRoleGroups roleGroupSizes separateConversionPhases count total -_id"
        )
      : [];
    const setupMap = new Map(
      setupDocs.map((doc) => [doc.id, doc.toJSON()])
    );

    for (let i in games) {
      let game = games[i];
      let newGame = {};

      newGame.id = game.id;
      newGame.type = game.type;
      newGame.setup = setupMap.get(game.settings.setup) || null;
      newGame.hostId = game.hostId;
      newGame.players = game.players.length;
      newGame.spectatorCount = game.spectatorCount;
      newGame.gameState = game.gameState;
      newGame.winnersInfo = game.winnersInfo;
      newGame.spectatorCount = game.spectatorCount;
      newGame.lobbyName = game.settings.lobbyName;
      newGame.ranked = game.settings.ranked;
      newGame.competitive = game.settings.competitive;
      newGame.guests = guestsAllowedInGame({
        settings: game.settings,
        lobby: game.lobby,
      });
      newGame.spectating = game.settings.spectating;
      newGame.scheduled = game.settings.scheduled;
      newGame.readyCheck = game.settings.readyCheck;
      newGame.noVeg = game.settings.noVeg;
      newGame.anonymousGame = game.settings.anonymousGame;
      newGame.anonymousDeck = game.settings.anonymousDeck;
      newGame.private = game.settings.private;
      newGame.status = game.status;
      newGame.lobby = game.lobby;
      newGame.endTime = 0;

      if (userId) {
        var reservations = await redis.getGameReservations(game.id);
        newGame.reserved = reservations.indexOf(userId) != -1;
      }

      games[i] = newGame;
    }

    if (
      (listName == "all" || listName == "finished") &&
      games.length < constants.lobbyPageSize
    ) {
      var gameFilter =
        lobby != "All" ? { lobby } : { lobby: { $ne: constants.testingLobby } };
      var finishedNeeded = constants.lobbyPageSize - games.length;
      var finishedSelect =
        "id type setup lobby lobbyName anonymousGame anonymousDeck ranked competitive private spectating guests readyCheck noVeg stateLengths gameTypeOptions broken winnersInfo playerIdMap playerAlignmentMap pastPregamePlayers endTime -_id";
      var finishedSetupSelect =
        "id gameType name roles closed useRoleGroups roleGroupSizes separateConversionPhases count total -_id";
      // A few extra rows so that dropping a repeated id still fills the page.
      var finishedLimit = finishedNeeded + FINISHED_DEDUPE_SLACK;
      var finishedGames;

      if (usePageOffset) {
        finishedGames = await models.Game.find(gameFilter)
          .select(finishedSelect)
          .sort({ endTime: -1, _id: -1 })
          .skip(gameListPaging.finishedSkip(start, liveCount))
          .limit(finishedLimit)
          .populate("setup", finishedSetupSelect);
      } else {
        finishedGames = await routeUtils.modelPageQuery(
          models.Game,
          gameFilter,
          "endTime",
          last,
          first,
          finishedSelect,
          finishedLimit,
          ["setup", finishedSetupSelect]
        );
      }

      finishedGames = gameListPaging
        .dedupeById(
          finishedGames.map((game) => {
            const row = game.toJSON();
            // Map snapshots belong to the game and its authorized review.
            // The public lobby list also contains private games.
            if (row.type === "Bounce") delete row.gameTypeOptions;
            return { ...row, status: "Finished" };
          }),
          games.map((game) => game.id)
        )
        .slice(0, finishedNeeded);
      games = games.concat(finishedGames);
    }

    res.send(games);
  } catch (e) {
    logger.error(e);
    res.send([]);
  }
});

// New-user tutorial: a private, unranked Frontier Justice game against
// scripted bots run inside the game server (Games/core/tutorial).
router.get("/tutorial/storylines", async function (req, res) {
  res.send(tutorialStorylines.summary());
});

// Close the tutorial lobby `gameId` that `userId` is still in (or still
// leaving: the game server may not have cleared it yet), so Play again can
// start a fresh one. Returns false when `gameId` is not this user's tutorial.
async function closeOldTutorial(userId, gameId) {
  const info = await redis.getGameInfo(gameId, true);

  if (info) {
    const tutorial = info.settings && info.settings.tutorial;
    if (!tutorial || info.hostId !== userId) return false;

    try {
      await Promise.race([
        gameLoadBalancer.cancelGame(userId, gameId),
        new Promise((resolve) => setTimeout(resolve, 5000)),
      ]);
    } catch (e) {
      logger.error(e);
    }
    // A timeout/unreachable worker is not evidence that the game is gone.
    if (await redis.gameExists(gameId)) return false;
  }

  // Clear only this game's pointer, never a newly acquired membership.
  await redis.leaveGame(userId, gameId);
  return true;
}

// Start a tutorial for `userId`. Shared by the tutorial picker, Play again
// and Rehost on a finished tutorial.
async function hostTutorial(res, userId, storyline) {
  const story = tutorialStorylines.get(storyline);
  if (!story) {
    errors.badRequest(res, "Unknown tutorial.");
    return;
  }
  if (!story.available) {
    errors.badRequest(res, `The ${story.title} tutorial is coming soon.`);
    return;
  }

  // One tutorial start at a time per user (double clicks, Play again racing
  // the picker). There is no cooldown between tutorials.
  if (await redis.getSetCreatingGame(userId)) {
    redis.unsetCreatingGame(userId);
    errors.conflict(res, "Your tutorial is already starting.");
    return;
  }

  try {
    // Play again: the previous tutorial lobby is closed, not a reason to
    // refuse. Any other game still has to be left first.
    const currentGame = await redis.inGame(userId);
    if (currentGame && !(await closeOldTutorial(userId, currentGame))) {
      errors.conflict(res, "You must leave your current game before starting the tutorial.");
      return;
    }

    const settings = {
      setup: JSON.parse(JSON.stringify(tutorialSetup)),
      lobby: "Main",
      lobbyName: `Tutorial: ${story.title}`,
      private: true,
      guests: true,
      ranked: false,
      competitive: false,
      spectating: false,
      readyCheck: false,
      noVeg: true,
      // Hours, as for any lobby. Left unset it is NaN, and the "waited too
      // long" close fires at once: the lobby shuts 30 seconds later unless
      // the game has started by then.
      pregameWaitLength: 1,
      // The controller advances phases; tutorials do not run a phase clock.
      stateLengths: { Day: 20 * 60 * 1000, Night: 20 * 60 * 1000 },
      gameTypeOptions: JSON.stringify({}),
      tutorial: { storyline: story.id },
    };

    // The bots are seated while the game is created. A lobby without them
    // (that game server could not add them, or runs code from before the
    // tutorial and treats it as a normal lobby) is closed rather than handed
    // to the player, and the next game server is tried.
    const servers = (await redis.getAllGameServerPorts().catch(() => []))
      .length;
    const attempts = Math.min(Math.max(servers, 1), 4);
    let gameId = null;
    for (let attempt = 1; attempt <= attempts && !gameId; attempt++) {
      const created = await gameLoadBalancer.createGame(
        userId,
        "Mafia",
        JSON.parse(JSON.stringify(settings))
      );
      const info = await redis.getGameInfo(created, true);
      const seated =
        info && Array.isArray(info.players) ? info.players.length : 0;
      if (seated >= tutorialSetup.total) {
        gameId = created;
        break;
      }
      logger.error(
        new Error(
          `Tutorial game ${created} on game server port ${
            info && info.port
          } has ${seated} of ${
            tutorialSetup.total
          } seats filled; closing it (attempt ${attempt} of ${attempts}).`
        )
      );
      try {
        await Promise.race([
          gameLoadBalancer.cancelGame(userId, created),
          new Promise((resolve) => setTimeout(resolve, 5000)),
        ]);
      } catch (e) {
        logger.error(e);
      }
      if (await redis.gameExists(created)) break;
      await redis.leaveGame(userId, created);
    }

    if (!gameId) {
      errors.serverError(res, "Unable to start the tutorial. Please try again.");
      return;
    }

    res.send(gameId);
  } finally {
    await redis.unsetCreatingGame(userId);
  }
}

router.post("/tutorial/host", async function (req, res) {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);

    if (!(await routeUtils.verifyPermission(userId, "playGame"))) {
      errors.forbidden(res, "You are unable to play games.");
      return;
    }

    await hostTutorial(res, userId, req.body.storyline);
  } catch (e) {
    logger.error(e);
    if (!res.headersSent)
      errors.serverError(res, "Unable to start the tutorial. Please try again.");
  }
});

async function connectGameRoute(req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var gameId = String(req.params.id);
    var userId = await routeUtils.verifyLoggedIn(req, true);
    const [game, currentGameId] = await Promise.all([
      redis.getGameConnectionInfo(gameId),
      userId ? redis.inGame(userId) : null,
    ]);

    const now = Date.now();
    const isSpectating =
      req.query.spectate === "true" || req.body?.spectate === true;

    if (!game) {
      errors.notFound(res, "Game not found.");
      return;
    }

    if (!userId) {
      errors.unauthorized(res, "You must be logged in to join or spectate games.");
      return;
    }

    if (isTestingLobby(game.lobby) && !(await canUseTesting(userId))) {
      errors.notFound(res, "Game not found.");
      return;
    }

    const account = await models.User.findOne({ id: userId, deleted: false })
      .select("id guest guestGamesPlayed")
      .lean();
    if (!account) {
      errors.unauthorized(res, "You must be logged in to join or spectate games.");
      return;
    }

    const isGuest = !!account.guest;
    const ip = routeUtils.getIP(req);
    const wantsBot =
      req.body?.bot === true ||
      req.body?.bot === "true" ||
      req.query.bot === "true" ||
      req.query.bot === true;
    let botMode = false;
    if (wantsBot) {
      if (!(devApiEnabled() && (await routeUtils.verifyPermission(userId, "devApi")))) {
        errors.forbidden(res, "You are unable to use test bots.");
        return;
      }
      botMode = true;
    }

    // Guests are mandatory in every ranked and unranked game, account-only in
    // competitive, and blocked from VPN/proxy/hosting networks, banned address
    // ranges and the guest game limit. Seat checks are skipped for a guest who
    // is already in this game so an IP change mid-game cannot lock them out,
    // but the VPN/hosting gate always applies: guests never play over a VPN,
    // not even when reconnecting to a game they already hold a seat in.
    if (isGuest) {
      const network = await checkGuestNetwork(ip);
      if (network.blocked) {
        res.status(403);
        res.send(guestNetworkBlockMessage(network));
        return;
      }

      if (currentGameId !== gameId) {
        if (!isSpectating && !guestsAllowedInGame(game)) {
          res.status(403);
          res.send(
            game.settings.competitive
              ? "Competitive games require an account. Sign in to play."
              : "You cannot join this game as a guest."
          );
          return;
        }

        if (
          !isSpectating &&
          !game.settings.tutorial &&
          Number(account.guestGamesPlayed || 0) >= constants.guestGameLimit
        ) {
          res.status(403);
          res.send(guestLimitMessage());
          return;
        }

        if (isBlockedIP(ip)) {
          res.status(403);
          res.send("Guest play is not available from this network. Please sign in.");
          return;
        }
      }
    }

    // Approved game blocks against the host and seated players, either way
    // (skipped if the user is already in this game so they can finish it).
    // Applies to spectating too.
    const userInThisGame = userId && currentGameId === gameId;
    if (userId && !userInThisGame) {
      const others = [game.hostId, ...(game.players || [])];
      if (await blocks.gameBlockedWithAny(userId, others)) {
        errors.forbidden(
          res,
          "You can't join this game because of a block between you and a player in it."
        );
        return;
      }
    }

    // If the user is in this game, then ignore all checks so that they can finish out the game
    if (!userInThisGame) {
      // Competitive checks
      if (userId && game.settings.competitive && !isSpectating) {
        const failureReason = await userCanPlayCompetitive(userId);
        if (failureReason) {
          res.status(400);
          res.send(failureReason);
          return;
        }
      }

      // Leave penalty checks
      if (userId && !isSpectating) {
        const leavePentalty = await models.LeavePenalty.findOne({
          userId: userId,
        }).select("canPlayAfter");

        if (leavePentalty && now < leavePentalty.canPlayAfter) {
          const minutesUntilCanPlayAgain = Math.trunc(
            (leavePentalty.canPlayAfter - now) / 60000
          );
          res.status(400);
          res.send(
            `You are unable to play games for another ${minutesUntilCanPlayAgain} minutes due to leaving game(s).`
          );
          return;
        }
      }

      if (userId && !(await routeUtils.verifyPermission(userId, "playGame"))) {
        errors.forbidden(res, "You are unable to play games.");
        return;
      }

      if (
        userId &&
        game.settings.ranked &&
        !(await routeUtils.verifyPermission(userId, "playRanked"))
      ) {
        errors.forbidden(
          res,
          "You are unable to play ranked games. Please contact an admin if this is in error."
        );
        return;
      }

      if (
        userId &&
        game.settings.competitive &&
        !(await routeUtils.verifyPermission(userId, "playCompetitive"))
      ) {
        errors.forbidden(
          res,
          "You are unable to play competitive games. Please contact an admin if this is in error."
        );
        return;
      }
    }

    // Record the game-join IP and device fingerprint for alt detection, and
    // attach them to the auth token so the game worker can apply the
    // guest-vs-account seat priority rule.
    const rawJoinFingerprint =
      req.body?.fingerprint ?? req.query.fingerprint;
    const joinFingerprintRaw = parseFingerprintParam(rawJoinFingerprint);
    const joinPrepared = prepareFingerprint(joinFingerprintRaw);
    if (isGuest && !joinPrepared) {
      const missing =
        rawJoinFingerprint == null || rawJoinFingerprint === "";
      await recordUserEvidence(userId, {
        source: "game",
        ip,
        outcome: "blocked-fingerprint",
        checks: { fingerprint: missing ? "absent" : "invalid" },
      }).catch(() => null);
      res.status(400);
      res.send("Could not verify this device. Refresh the page and try again.");
      return;
    }
    const joinFingerprint = joinPrepared?.fingerprint || normalizeFingerprint(joinFingerprintRaw);
    const joinRestrictDigest = joinPrepared?.restrictDigest || null;
    await recordUserEvidence(userId, {
      source: "game",
      ip,
      rawFingerprint: joinFingerprintRaw || joinFingerprint || undefined,
      fingerprint: joinFingerprint || undefined,
    }).catch(() => null);

    var type = game.type;
    var port = game.port;
    if (!type || isNaN(port)) {
      return errors.serverError(res, "Could not load game. Please refresh and try again.");
    }
    if (req.method === "POST" && !botMode && !isSpectating && !userInThisGame) {
      await leaveCurrentGame(userId, currentGameId, true);
    }
    const token = await redis.createAuthToken(userId, {
      ip,
      fingerprint: joinFingerprint,
      restrictDigest: joinRestrictDigest,
      guest: isGuest,
      gameId,
      joinMode: botMode
        ? "bot"
        : userInThisGame
          ? "reconnect"
          : isSpectating
            ? "spectate"
            : "play",
    });
    res.send({ port, type, token, hostId: game.hostId });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load game. Please refresh and try again.");
  }
}

router.get("/:id/connect", connectGameRoute);
router.post("/:id/connect", connectGameRoute);

router.get("/:id/review/data", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req, true);
    var gameId = String(req.params.id);
    var perm = "reviewPrivate";

    let game = await models.Game.findOne({ id: gameId })
      .select("-_id")
      .populate("setup", "-_id")
      .populate([{
        path: "users",
        select: "id avatar tag guest settings customEmotes -_id",
        populate: [
          {
            path: "customEmotes",
            model: "CustomEmote",
            select: "id extension name -_id",
          },
        ],
      },
    {
        path: "spectatorsUsers",
        select: "id avatar tag guest settings customEmotes -_id",
        populate: [
          {
            path: "customEmotes",
            model: "CustomEmote",
            select: "id extension name -_id",
          },
        ],
      }]
    );

    

    if (!game) {
      errors.notFound(res, "Game not found");
      return;
    }

    // Finished public games are reviewable without an account, matching the
    // Review links in the lobby. Private and Testing games remain gated below.
    if (game !== null) {
      game = game.toJSON();

      // Guest seats are omitted from older stored users arrays; realign with playerIdMap.
      if (game.users.length !== game.players.length) {
        game.users = alignPopulatedUsersWithSeats(
          game.players,
          game.playerIdMap,
          game.users
        );
      }

      const spectatorIdMap = game.spectatorIdMap || "{}";
      if (
        Object.keys(JSON.parse(spectatorIdMap)).length > 0 &&
        game.spectatorsUsers.length !== game.spectators.length
      ) {
        game.spectatorsUsers = alignPopulatedUsersWithSeats(
          game.spectators,
          spectatorIdMap,
          game.spectatorsUsers
        );
      }

      game.users = await Promise.all(game.users.map(enrichReviewUser));
      game.spectatorsUsers = await Promise.all(
        game.spectatorsUsers.map(enrichReviewUser)
      );

      for (let user of game.users) {
        if (user) utils.remapCustomEmotes(user, user.id);
      }

      for (let spectator of game.spectatorsUsers) {
        if (spectator) utils.remapCustomEmotes(spectator, spectator.id);
      }

      function userIsInGame() {
        for (let user of game.users) {
          if (user && user.id == userId) {
            return true;
          }
        }
        return false;
      }
      if (isTestingLobby(game.lobby)) {
        if (await canUseTesting(userId)) res.send(game);
        else errors.notFound(res, "Game not found");
        return;
      }

      if (
        !game.private ||
        (await routeUtils.verifyPermission(userId, perm)) ||
        userIsInGame()
      ) {
        res.send(game);
        return;
      } else {
        errors.notFound(res, "Game not found");
        return;
      }
    }
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load game info. Please refresh and try again.");
  }
});

router.get("/:id/info", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var gameId = String(req.params.id);
    var game = await redis.getGameInfo(gameId);

    if (!game) {
      game = await models.Game.findOne({ id: gameId })
        .select(
          "type users spectatorsUsers players spectators left stateLengths lobbyName ranked competitive anonymousGame anonymousDeck spectating guests readyCheck noVeg startTime endTime gameTypeOptions winners winnersInfo kudosReceiver kudosReceivers playerIdMap playerAlignmentMap pastPregamePlayers skillRatingChanges -_id"
        )
        .populate("users", "id name avatar guest -_id");

      if (!game) {
        errors.notFound(res, "Game not found");
        return;
      }

      game = game.toJSON();
      game.totalPlayers = game.players.length - game.left.length;
      game.players = game.users.slice(
        0,
        game.players.length - game.left.length
      );
      game.spectators = game.spectators;
      game.settings = {
        ranked: game.ranked,
        competitive: game.competitive,
        spectating: game.spectating,
        anonymousGame: game.anonymousGame,
        anonymousDeck: game.anonymousDeck,
        guests: game.guests,
        readyCheck: game.readyCheck,
        noVeg: game.noVeg,
        stateLengths: game.stateLengths,
        gameTypeOptions: JSON.parse(game.gameTypeOptions),
      };

      delete game.users;
      delete game.ranked;
      delete game.competitive;
      delete game.spectating;
      delete game.anonymousGame;
      delete game.anonymousDeck;
      delete game.stateLengths;
      delete game.gameTypeOptions;
    } else {
      delete game.port;
    }

    if (game.type === "Bounce") delete game.settings?.gameTypeOptions?.mapCode;
    res.send(game);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load game info. Please refresh and try again.");
  }
});

router.post("/host", async function (req, res) {
  var rehostId = null;
  // Set while this request holds the claim to rehost `rehostId`
  var rehostToken = null;

  try {
    var userId;

    if (process.env.BOT_KEY && req.body.key == process.env.BOT_KEY) userId = req.body.userId;
    else userId = await routeUtils.verifyLoggedIn(req);

    if (!(await routeUtils.verifyPermission(userId, "playGame"))) {
      errors.forbidden(res, "You are unable to play games.");
      return;
    }

    // Guests may host games they can play; setup creation/editing stays
    // account-only in routes/setup.js.

    // Tutorial setups only run through hostTutorial. Rehost on a finished
    // tutorial acts like Play again: a fresh tutorial of the same storyline.
    if (String(req.body.setup) === tutorialSetup.id) {
      const oldGame = req.body.rehost
        ? await redis.getGameInfo(String(req.body.rehost), true)
        : null;
      const storyline =
        oldGame && oldGame.hostId === userId && oldGame.settings && oldGame.settings.tutorial
          ? oldGame.settings.tutorial.storyline
          : null;
      if (!storyline) {
        errors.badRequest(res, "To replay the tutorial, use Play again.");
        return;
      }
      await hostTutorial(res, userId, storyline);
      return;
    }

    rehostId = req.body.rehost && String(req.body.rehost);
    var rehostSource = null;

    if (rehostId) {
      // Carry over the old lobby's settings (ready check, anonymous deck,
      // private, timers...). They still go through every check below.
      rehostSource = await rehost.getRehostSource(rehostId, userId);

      if (rehostSource && rehostSource.gameType === String(req.body.gameType)) {
        Object.assign(req.body, rehostSource.body);
        // Carry the exact arena played, even after a library edit or deletion.
        if (rehostSource.gameType === "Bounce" && rehostSource.body.mapCode) {
          req.body.mapId = "custom";
        }
        if (rehostSource.gameType === "Bounce") delete req.body.mapRevision;
        delete req.body.scheduled;
      } else rehostSource = null;
    }

    // Guests may host, but only games/settings they can actually join and
    // while under the guest game limit / network gates. This runs after a
    // rehost copies its old settings and before any lobby or membership is
    // claimed.
    const hostAccount = await models.User.findOne({ id: userId, deleted: false })
      .select("guest guestGamesPlayed")
      .lean();
    if (hostAccount && hostAccount.guest) {
      const guestHostIp = routeUtils.getIP(req);
      const guestCompetitive = Boolean(req.body.competitive);
      if (
        !guestsAllowedInGame({
          settings: { competitive: guestCompetitive },
          lobby: String(req.body.lobby),
        })
      ) {
        errors.forbidden(
          res,
          guestCompetitive
            ? "Competitive games require an account. Sign in to play."
            : "You cannot host this game as a guest."
        );
        return;
      }
      if (Number(hostAccount.guestGamesPlayed || 0) >= constants.guestGameLimit) {
        errors.forbidden(res, guestLimitMessage());
        return;
      }
      const network = await checkGuestNetwork(guestHostIp);
      // In production an unavailable reputation index fails closed; in
      // development/test fixtures without the data file an ordinary guest can
      // still exercise hosting (the join path always enforces the gate).
      if (
        network.blocked &&
        (!network.unavailable || process.env.NODE_ENV === "production")
      ) {
        errors.forbidden(res, guestNetworkBlockMessage(network));
        return;
      }
      if (isBlockedIP(guestHostIp)) {
        errors.forbidden(res, "Guest play is not available from this network. Please sign in.");
        return;
      }
    }

    if (rehostId) {
      // One new lobby per finished game: the first participant to click
      // claims it, everyone after that are sent to the lobby it made.
      const claim = await rehost.claimRehost(rehostId, {
        canCreate: Boolean(rehostSource),
      });

      if (claim.gameId) {
        res.send(claim.gameId);
        return;
      }

      if (claim.busy) {
        errors.conflict(res, "This game is already being rehosted. Please try again in a moment.");
        return;
      }

      if (claim.token) rehostToken = claim.token;
      // Not in the old game and nothing to join: host a normal lobby.
      else rehostId = null;
    }

    var gameType = String(req.body.gameType);
    var lobby = String(req.body.lobby);
    var lobbyName = req.body.lobbyName ? String(req.body.lobbyName) : null;
    var scheduled = Number(req.body.scheduled);

    const now = Date.now();

    if (
      !routeUtils.validProp(gameType) ||
      constants.gameTypes.indexOf(gameType) == -1
    ) {
      errors.badRequest(res, "Invalid game type.");
      return;
    }

    if (constants.disabledGameTypes.indexOf(gameType) !== -1) {
      errors.badRequest(
        res,
        `${gameType} is no longer available for new games.`
      );
      return;
    }

    if (isTestingLobby(lobby)) {
      if (!(await canUseTesting(userId))) {
        errors.badRequest(res, "Invalid lobby.");
        return;
      }
      if (req.body.ranked || req.body.competitive) {
        errors.badRequest(res, "Testing lobby games cannot be ranked or competitive.");
        return;
      }
      req.body.private = true;
    } else if (
      !routeUtils.validProp(lobby) ||
      constants.lobbies.indexOf(lobby) == -1
    ) {
      errors.badRequest(res, "Invalid lobby.");
      return;
    }

    if (rehostId) {
      // A lobby rehosted before claims were tracked
      var openGames = await redis.getOpenGames(gameType);

      for (let game of openGames) {
        if (game.settings.rehostId == rehostId) {
          await redis.finishRehost(rehostId, game.id);
          rehostToken = null;
          res.send(game.id);
          return;
        }
      }
    }

    var configuredStateLengths = Object(req.body.stateLengths);
    var stateLengths = {};
    var isCompetitive = Boolean(req.body.competitive);
    // Re-evaluate the submitted mode, including rehosts and values retained
    // before toggling ranked/competitive in the hosting dialog. Gameplay
    // durations are never host-configurable in either mode.
    var restrictedDurations = Boolean(req.body.ranked) || isCompetitive;

    for (let stateName in constants.configurableStates[gameType]) {
      let min = constants.configurableStates[gameType][stateName].min;
      let max = constants.configurableStates[gameType][stateName].max;
      let stateLength = Number(configuredStateLengths[stateName]) * 60 * 1000;

      if (restrictedDurations || isNaN(stateLength) || stateLength < min || stateLength > max)
        stateLength = constants.configurableStates[gameType][stateName].default;

      stateLengths[stateName] = stateLength;
    }

    if (!req.body.setup) {
      errors.unprocessable(res, "Please select a setup");
      return;
    }

    var setup = await models.Setup.findOne({
      id: String(req.body.setup),
    }).select("-_id -__v -creator -hash");

    if (!setup) {
      errors.notFound(res, "Setup not found");
      return;
    }

    if (setup.gameType != gameType) {
      errors.badRequest(res, "Invalid setup for this game");
      return;
    }

    const fixedPlayerTotal = constants.fixedPlayerTotals?.[gameType];
    if (
      fixedPlayerTotal != null &&
      Number(setup.total) !== fixedPlayerTotal
    ) {
      errors.badRequest(
        res,
        `${gameType} only supports ${fixedPlayerTotal}-player setups.`
      );
      return;
    }

    if (req.body.ranked && !setup.ranked) {
      errors.forbidden(
        res,
        "This setup has not been approved for ranked play. Please contact an admin if this is in error."
      );
      return;
    }

    let roundInfo;
    if (req.body.competitive) {
      roundInfo = await redis.getCompRoundInfo();

      // Check if the competitive round is completed or paused
      if (!isRoundPlayable(roundInfo.round)) {
        errors.forbidden(
          res,
          "Competitive is not currently open. You cannot host competitive games at this time."
        );
        return;
      }
      if (roundInfo.seasonPaused) {
        errors.forbidden(
          res,
          "The competitive round is currently paused. You cannot host competitive games at this time."
        );
        return;
      }

      let setupAllowed = false;
      for (const allowedSetup of roundInfo.allowedSetups) {
        if (setup.id === allowedSetup.id) {
          setupAllowed = true;
        }
      }

      if (!setupAllowed) {
        errors.forbidden(
          res,
          "This setup is not allowed for the current round. Please contact an admin if this is in error."
        );
        return;
      }
    }

    if (req.body.ranked && req.body.competitive) {
      errors.badRequest(res, "You cannot host a game that is both ranked and competitive.");
      return;
    }

    if (req.body.ranked && req.body.private) {
      errors.badRequest(res, "Ranked games cannot be private.");
      return;
    }

    if (req.body.competitive && req.body.private) {
      errors.badRequest(res, "Competitive games cannot be private.");
      return;
    }

    if (
      req.body.ranked &&
      !(await routeUtils.verifyPermission(userId, "playRanked"))
    ) {
      errors.forbidden(
        res,
        "You are unable to play ranked games. Please contact an admin if this is in error."
      );
      return;
    }

    if (
      req.body.competitive &&
      !(await routeUtils.verifyPermission(userId, "playCompetitive"))
    ) {
      errors.forbidden(
        res,
        "You are unable to play competitive games. Please contact an admin if this is in error."
      );
      return;
    }

    const user = await redis.getUserInfo(userId);

    if (userId && req.body.competitive) {
      const failureReason = await userCanPlayCompetitive(userId);
      if (failureReason) {
        res.status(400);
        res.send(failureReason);
        return;
      }
    }

    const leavePentalty = await models.LeavePenalty.findOne({
      userId: userId,
    }).select("canPlayAfter");
    if (leavePentalty) {
      if (now < leavePentalty.canPlayAfter) {
        const minutesUntilCanPlayAgain = Math.trunc(
          (leavePentalty.canPlayAfter - now) / 60000
        );
        res.status(400);
        res.send(
          `You are unable to play games for another ${minutesUntilCanPlayAgain} minutes due to leaving game(s).`
        );
        return;
      }
    }

    // Ranked and competitive games must not allow no-vegging. The hosting
    // dialog hides the option, but the request can still carry it — including a
    // value left set before the host ticked ranked, since the field is only
    // hidden, not cleared.
    const noVeg = Boolean(req.body.noVeg) && !req.body.ranked && !isCompetitive;

    var settings = await settingsChecks[gameType](req.body, setup, userId);

    if (typeof settings == "string") {
      errors.badRequest(res, settings);
      return;
    }
    settings.anonymousGame = Boolean(req.body.anonymousGame);
    settings.anonymousDeckId = String(req.body.anonymousDeckId);

    if (restrictedDurations && gameType === "Mafia") {
      settings.extendLength = constants.competitiveDefaults.Mafia.extendLength;
    }

    if (settings.anonymousGame) {
      let decks = [];
      for (let item of settings.anonymousDeckId.split(",")) {
        let deck = await models.AnonymousDeck.findOne({
          id: item.trim(),
        }).select("id name disabled profiles");
        if (!deck) {
          errors.notFound(res, "Unable to find anonymous deck.");
          return;
        }

        deck = deck.toJSON();

        if (deck.disabled) {
          errors.forbidden(res, "This deck has been disabled by a moderator.");
          return;
        }
        let deckProfiles = await models.DeckProfile.find({
          _id: { $in: deck.profiles },
        }).select("name avatar id deathMessage color");

        if (!deckProfiles) {
          errors.notFound(res, "Unable to find profiles.");
          return;
        }

        if (deckProfiles.length < setup.total) {
          errors.badRequest(res, "This deck is too small for the chosen setup.");
          return;
        }
        let jsonProfiles = [];
        for (let profile of deckProfiles) {
          profile = profile.toJSON();
          jsonProfiles.push(profile);
        }
        deck.profiles = jsonProfiles;
        decks.push(deck);
      }

      settings.anonymousDeck = decks;
    }

    var lobbyCheck = lobbyChecks[lobby](gameType, req.body, setup);

    if (typeof lobbyCheck == "string") {
      errors.badRequest(res, lobbyCheck);
      return;
    }

    setup = setup.toJSON();
    setup.roles = JSON.parse(setup.roles);

    if (await redis.getSetCreatingGame(userId)) {
      errors.conflict(res, "Already creating a game.");
      redis.unsetCreatingGame(userId);
      return;
    }

    if (scheduled && (await redis.hostingScheduled(userId))) {
      errors.conflict(res, "You already have a game scheduled.");
      redis.unsetCreatingGame(userId);
      return;
    }

    if (scheduled && scheduled < Date.now() + 5 * 60 * 1000) {
      errors.badRequest(res, "Games must be scheduled at least 5 minutes in advance.");
      redis.unsetCreatingGame(userId);
      return;
    }

    if (scheduled && scheduled > Date.now() + 4 * 7 * 24 * 60 * 60 * 1000) {
      errors.badRequest(res, "Games must be scheduled to start within 4 weeks.");
      redis.unsetCreatingGame(userId);
      return;
    }

    if (!(await routeUtils.rateLimit(userId, "hostGame", res))) {
      redis.unsetCreatingGame(userId);
      return;
    }

    // A lobby name is custom unless it is blank or the default for this host.
    // The flag goes with the game so a rehost can tell the two apart.
    const lobbyNameCustom = isCustomLobbyName(lobbyName, user.name);
    if (!lobbyNameCustom) lobbyName = defaultLobbyName(user.name);
    lobbyName = lobbyName.substring(0, 50);

    try {
      if (!scheduled && (await leaveCurrentGame(userId, await redis.inGame(userId), true))) {
        errors.conflict(res, "You must leave your current game before creating a new one.");
        redis.unsetCreatingGame(userId);
        return;
      }

      var gameId = await gameLoadBalancer.createGame(userId, gameType, {
        setup: setup,
        lobby: lobby,
        lobbyName: lobbyName,
        lobbyNameCustom: lobbyNameCustom,
        private: Boolean(req.body.private),
        // Guests are mandatory in every non-competitive game.
        guests: !isCompetitive,
        ranked: Boolean(req.body.ranked),
        competitive: Boolean(req.body.competitive),
        spectating:
          req.body.spectating === true || req.body.spectating === "true",
        rehostId: rehostId,
        scheduled: scheduled,
        readyCheck: isCompetitive ? true : Boolean(req.body.readyCheck),
        noVeg: noVeg,
        stateLengths: stateLengths,
        gameTypeOptions: JSON.stringify({ deckSize: req.body.deckSize || "standard" }),
        ...settings,
        competitiveRound: roundInfo && {
          season: roundInfo.seasonNumber,
          number: roundInfo.round.number,
        },
      });

      if (isTestingLobby(lobby))
        await redis.client.setexAsync(`devapi:game:${gameId}:creator`, 7 * 24 * 3600, userId);
      if (rehostToken) {
        await redis.finishRehost(rehostId, gameId);
        rehostToken = null;
      }

      res.send(gameId);
      redis.unsetCreatingGame(userId);

      if (rehostSource) {
        // Invite everyone still in the old game's postgame to the new lobby
        gameLoadBalancer
          .notifyRehost(rehostId, gameId, {
            hostId: userId,
            hostName: user.name,
            setup: rehost.setupSummary(setup),
          })
          .catch((e) => logger.error(e));
      }

      let ping;
      if (gameType !== "Mafia") {
        ping = "<@&1118235252784111666>\n";
      } else if (req.body.competitive) {
        ping = "<@&1180218020069650433>\n";
      } else if (req.body.ranked) {
        ping = "<@&1118005995579379823>\n";
      } else {
        ping = "<@&1118006284462063666>\n";
      }
      if (!req.body.private) {
        if (process.env.DISCORD_GAME_HOOK) {
          try {
            await axios({
              method: "POST",
              url: process.env.DISCORD_GAME_HOOK,
              data: {
                content: `New game! https://ultimafia.com/game/${gameId}\n${ping}${setup.name}`,
                username: "GameBot",
              },
            });
          } catch (e) {
            console.log("error: ", e);
          }
        }
      }
    } catch (e) {
      redis.unsetCreatingGame(userId);
      throw e;
    }
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Unable to host the game right now. Try again in a moment.");
  } finally {
    // Hosting failed (a check refused it, or an error): let the next click try.
    if (rehostToken)
      redis.releaseRehost(rehostId, rehostToken).catch((e) => logger.error(e));
  }
});

router.post("/reserve", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var gameId = String(req.body.gameId);

    if (!(await routeUtils.verifyPermission(userId, "playGame"))) {
      errors.forbidden(res, "You are unable to play games.");
      return;
    }

    var game = await redis.getGameInfo(gameId);

    if (!game) {
      errors.notFound(res, "Game not found.");
      return;
    }

    if (!game.settings.scheduled) {
      errors.conflict(res, "Game is not scheduled to start in the future.");
      return;
    }

    if (game.settings.scheduled <= Date.now()) {
      errors.conflict(
        res,
        "Reservations are closed, try joining if the game has not started yet."
      );
      return;
    }

    var reserved = await redis.reserveGame(userId, gameId);

    if (reserved) res.send("Spot reserved!");
    else
      res.send(
        "Reservations are full. You have been added to the backup queue."
      );
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not reserve seat in game. Please try again.");
  }
});

router.post("/unreserve", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var gameId = String(req.body.gameId);

    var game = await redis.getGameInfo(gameId);

    if (!game) {
      errors.notFound(res, "Game not found.");
      return;
    }

    if (!game.settings.scheduled) {
      errors.conflict(res, "Game is not scheduled to start in the future.");
      return;
    }

    await redis.unreserveGame(userId, gameId);
    res.send("Game reservation cancelled.");
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not unreserve seat in game. Please try again.");
  }
});

router.post("/:id/archive", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var gameId = String(req.params.id);

    var user = await models.User.findOne({ id: userId, deleted: false }).select(
      "itemsOwned _id"
    );
    user = user.toJSON();

    var itemsOwned = await redis.getUserItemsOwned(userId);

    if (!itemsOwned.archivedGames) {
      errors.forbidden(res, "You must purchase archived games from the Shop.");
      return;
    }

    var archivedGames = await models.ArchivedGame.find({
      user: user._id,
    }).select("user game");
    if (archivedGames.length >= itemsOwned.archivedGamesMax) {
      errors.forbidden(res, "You must purchase additional archived games from the Shop.");
      return;
    }

    var game = await models.Game.findOne({ id: gameId })
      .select("type setup startTime _id")
      .populate("setup", "name -_id");

    if (!game) {
      errors.notFound(res, "Game not found");
      return;
    }

    if (
      archivedGames
        .map((item) => item.game.toString())
        .includes(game._id.toString())
    ) {
      errors.conflict(res, "You've already archived this game.");
      return;
    }

    var descriptionDate = new Date(game.startTime).toDateString();

    var archivedGame = new models.ArchivedGame({
      user: user._id,
      game: game._id,
      description: `${game.type} ${game.setup.name} ${descriptionDate}`,
    });
    await archivedGame.save();

    res.send("Successfully archived game.");
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not archive game. Please try again.");
  }
});

router.delete("/:id/archive", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var gameId = String(req.params.id);

    var user = await models.User.findOne({ id: userId }).select("_id");
    var game = await models.Game.findOne({ id: gameId }).select("_id");

    var status = await models.ArchivedGame.deleteOne({
      user: user._id,
      game: game._id,
    });

    if (status.deletedCount > 0) {
      res.send("Successfully unarchived game.");
      return;
    } else {
      return;
    }
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not delete archived game. Please try again.");
  }
});

router.post("/cancel", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var gameId = String(req.body.gameId);

    var game = await redis.getGameInfo(gameId);

    if (!game) {
      errors.notFound(res, "Game not found.");
      return;
    }

    if (userId != game.hostId) {
      errors.forbidden(res, "You are not the host of this game.");
      return;
    }

    if (!game.settings.scheduled) {
      errors.conflict(res, "Game is not scheduled to start in the future.");
      return;
    }

    await gameLoadBalancer.cancelGame(userId, gameId);
    res.send("Scheduled game cancelled.");
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not cancel scheduled game. Please try again.");
  }
});

const lobbyChecks = {
  [constants.testingLobby]: () => {},
  Main: (gameType, setup, settings) => {
    if (gameType != "Mafia") return "Only Mafia is allowed in the Main lobby.";

    if (setup.competitive)
      return "Competitive games are not allowed in the Main lobby.";
  },
  Sandbox: (gameType, setup, settings) => {
    if (setup.ranked) return "Ranked games are not allowed in Sandbox lobby.";

    if (setup.competitive)
      return "Competitive games are not allowed in Sandbox lobby.";
  },
  Competitive: (gameType, setup, settings) => {
    if (gameType != "Mafia")
      return "Only Mafia is allowed in Competitive lobby.";

    if (setup.ranked)
      return "Ranked games are not allowed in Competitive lobby.";

    if (!setup.competitive)
      return "Only competitive games are allowed in Competitive lobby";
  },
  Games: (gameType, setup, settings) => {
    if (gameType == "Mafia")
      return "Only games other than Mafia are allowed in Games lobby.";
  },
  Survivor: (gameType, setup, settings) => {
    if (setup.ranked) return "Ranked games are not allowed in Survivor lobby.";

    if (setup.competitive)
      return "Competitive games are not allowed in Survivor lobby.";
  },
  Roleplay: (gameType, setup, settings) => {
    if (!setup.anonymousGame)
      return "Only Anonymous games are allowed in Roleplay lobby.";
  },
};

const settingsChecks = {
  Mafia: (settings, setup) => {
    var extendLength = Number(settings.extendLength);
    if (extendLength < 0 || extendLength > 5)
      return "Extension length must be between 1 and 5 minutes.";

    var pregameWaitLength = Number(settings.pregameWaitLength);
    if (pregameWaitLength < 1 || pregameWaitLength > 6) {
      return "Pregame wait length must be between 1 and 6 hours.";
    }

    var advancedHosting = Boolean(settings.advancedHosting);

    return { extendLength, pregameWaitLength, advancedHosting };
  },
  Jotto: (settings, setup) => {
    let wordLength = Number(settings.wordLength);
    if (wordLength < 4 || wordLength > 5) {
      return "We only support Jotto for 4 or 5 letters.";
    }

    let duplicateLetters = Boolean(settings.duplicateLetters);
    let competitiveMode = Boolean(settings.competitiveMode);
    let forbiddenMode = Boolean(settings.forbiddenMode);
    let winOnAnagrams = Boolean(settings.winOnAnagrams);
    let numAnagramsRequired = Number(settings.numAnagramsRequired);

    if (numAnagramsRequired < 1) {
      return "Number of required anagrams must be at least 1";
    }

    return {
      wordLength,
      duplicateLetters,
      competitiveMode,
      forbiddenMode,
      winOnAnagrams,
      numAnagramsRequired,
    };
  },
  Acrotopia: (settings, setup) => {
    let roundAmt = settings.roundAmt;
    let acronymSize = settings.acronymSize;
    let enablePunctuation = settings.enablePunctuation;
    let standardiseCapitalisation = settings.standardiseCapitalisation;
    let turnOnCaps = settings.turnOnCaps;

    return {
      roundAmt,
      acronymSize,
      enablePunctuation,
      standardiseCapitalisation,
      turnOnCaps,
    };
  },
  "Secret Dictator": (settings, setup) => {
    return {};
    // return "Secret Dictator is currently not available.";
  },
  "Wacky Words": (settings, setup) => {
    let roundAmt = settings.roundAmt;
    let acronymSize = settings.acronymSize;
    let enablePunctuation = settings.enablePunctuation;
    let standardiseCapitalisation = settings.standardiseCapitalisation;
    let turnOnCaps = settings.turnOnCaps;
    let isRankedChoice = settings.isRankedChoice;
    let votesToPoints = settings.votesToPoints;

    return {
      roundAmt,
      acronymSize,
      enablePunctuation,
      standardiseCapitalisation,
      turnOnCaps,
      isRankedChoice,
      votesToPoints,
    };
  },
  "Draw It": (settings, setup) => {
    let roundAmt = settings.roundAmt;
    let wordDeckId = settings.wordDeckId;

    return {
      roundAmt,
      wordDeckId,
    };
  },
  "Liars Dice": (settings, setup) => {
    let wildOnes = settings.wildOnes;
    let spotOn = settings.spotOn;
    let startingDice = settings.startingDice;

    return {
      wildOnes,
      spotOn,
      startingDice,
    };
  },
  "Texas Hold Em": (settings, setup) => {
    let minimumBet = settings.minimumBet;
    let startingChips = settings.startingChips;
    let MaxRounds = settings.MaxRounds;

    return {
      minimumBet,
      startingChips,
      MaxRounds,
    };
  },
  Cheat: (settings, setup) => {
    let MaxRounds = settings.MaxRounds;

    return {
      MaxRounds,
    };
  },
  Ratscrew: (settings, setup) => {
    let MaxRounds = settings.MaxRounds;
    const sumToTen = !!settings.sumToTen;
    const marriageRule = !!settings.marriageRule;

    return {
      MaxRounds,
      sumToTen,
      marriageRule,
    };
  },
  Battlesnakes: (settings, setup) => {
    const boardSize = settings.boardSize;
    const deadSnakeObstacles = settings.deadSnakeObstacles ?? true;
    const ifWallsAreTransparent = settings.ifWallsAreTransparent ?? true;

    return {
      boardSize,
      deadSnakeObstacles,
      ifWallsAreTransparent,
    };
  },
  "Dice Wars": (settings, setup) => {
    const mapSize = settings.mapSize;
    const maxDice = settings.maxDice;
    const discardReserveDice = settings.discardReserveDice !== false;

    return {
      mapSize,
      maxDice,
      discardReserveDice,
    };
  },
  "Connect Four": (settings, setup) => {
    const boardX = settings.boardX;
    const boardY = settings.boardY;

    return {
      boardX,
      boardY,
    };
    // return "Connect Four is currently not available.";
  },
  "Spot It": (settings, setup) => {
    return {
      deckSize: settings.deckSize || "standard",
    };
  },
  Battleship: (settings, setup) => {
    return {};
  },
  Chess: (settings, setup) => {
    return {};
  },
  Bounce: async (settings, setup, userId) => {
    const mode = normalizeMode(settings.mode || setup.mode);
    const teams = normalizeTeams(settings.teams ?? setup.teams);
    if (teams >= 2 && setup && Number(setup.total) < teams) {
      return `Bounce with ${teams} teams needs a setup with at least ${teams} players.`;
    }
    const roundsRaw = Number(settings.roundsToWin ?? setup.roundsToWin ?? 3);
    const roundsToWin = Number.isFinite(roundsRaw)
      ? Math.max(1, Math.min(20, Math.floor(roundsRaw)))
      : 3;
    const timeRaw = Number(settings.roundTime ?? setup.roundTime ?? 0);
    const roundTime = Number.isFinite(timeRaw)
      ? Math.max(0, Math.min(900, Math.floor(timeRaw)))
      : 0;

    const selection = await resolveSelection({
      mapId: settings.mapId || setup.mapId || "classic-chaz",
      mapCode: settings.mapCode || setup.mapCode,
      revision: settings.mapRevision,
    }, userId);
    if (!selection.ok) return selection.error;
    return { mode, teams, roundsToWin, roundTime, mapId: selection.mapId, mapCode: selection.mapCode };
  },
};

module.exports = router;
