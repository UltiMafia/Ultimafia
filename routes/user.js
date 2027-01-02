const express = require("express");
const bluebird = require("bluebird");
const fs = require("fs");
const fbAdmin = require("firebase-admin");
const formidable = bluebird.promisifyAll(require("formidable"), {
  multiArgs: true,
});
const sharp = require("sharp");
const shortid = require("shortid");
const color = require("color");
const axios = require("axios");
const models = require("../db/models");
const wrapped = require("../modules/wrapped");
const routeUtils = require("./utils");
const utils = require("../lib/Utils");
const dateOnly = require("../lib/dateOnly");
const redis = require("../modules/redis");
const githubContributions = require("../modules/githubContributions");
const constants = require("../data/constants");
const dbStats = require("../db/stats");
const { colorHasGoodContrastForBothThemes } = require("../shared/colors");
const logger = require("../modules/logging")(".");
const errors = require("../lib/errors");
const { emailTakenByOther, planEmailSync } = require("../modules/accountEmail");
const { recordUserEvidence } = require("../modules/userEvidence");
const { guestSignupsEnabled } = require("../modules/siteSettings");
const { canReviewGame } = require("../modules/gameReviewAccess");
const stockMarket = require("../lib/StockMarket");
const skillRatingModule = require("../modules/skillRating");
const blocks = require("../modules/blocks");
const { MIN_RATED_GAMES } = skillRatingModule;
const router = express.Router();

/** Keep in sync with `isRetroThemeForcedByCalendar` in react_main/src/utils/holidayThemes.js */
function isRetroThemeForcedByCalendar(date = new Date()) {
  const month = date.getMonth();
  const day = date.getDate();
  return (month === 2 && day === 30) || (month === 3 && day === 1);
}

// Helper function to resolve user ID from identifier (ID or vanity URL)
async function resolveUserId(identifier) {
  // First try to find user by ID
  let user = await models.User.findOne({
    id: identifier,
    deleted: false,
  }).select("id -_id");

  if (user) {
    return user.id;
  }

  // If not found by ID, try to find by vanity URL
  const vanityUrl = await models.VanityUrl.findOne({
    url: identifier,
  }).select("userId -_id");

  if (vanityUrl) {
    // Verify the user still exists and is not deleted
    const userByVanity = await models.User.findOne({
      id: vanityUrl.userId,
      deleted: false,
    }).select("id -_id");

    if (userByVanity) {
      return userByVanity.id;
    }
  }

  return null;
}
// Guest profile game lists only include games that are safe to show without
// an account: not private, anonymous, broken, or from the Testing lobby.
const publicProfileGameFilter = {
  private: { $ne: true },
  anonymousGame: { $ne: true },
  broken: { $ne: true },
  lobby: { $ne: "Testing" },
};

function pokePairIds(id1, id2) {
  return id1 < id2 ? { userA: id1, userB: id2 } : { userA: id2, userB: id1 };
}

function isPokeExpired(poke) {
  return poke.status === "pending" &&
    Date.now() - poke.updatedAt > constants.pokeExpiryMillis;
}

function isDismissCooldownActive(poke) {
  return poke.status === "dismissed" && poke.dismissedAt &&
    Date.now() - poke.dismissedAt < constants.pokeDismissCooldownMillis;
}

const mongo = require("mongodb");
const ObjectID = mongo.ObjectID;

const youtubeRegex =
  /^.*((youtu.be\/)|(v\/)|(\/u\/\w\/)|(embed\/)|(watch\?))\??v?=?([^#\&\?]{11}).*/;
const soundcloudRegex = /^https?:\/\/(www\.)?soundcloud\.com\/[^\/]+\/[^\/\?]+/;
const spotifyRegex =
  /^https?:\/\/open\.spotify\.com\/(track|album|playlist|artist)\/[a-zA-Z0-9]+/;
const vimeoRegex = /^https?:\/\/(www\.)?vimeo\.com\/(\d+)/;
const invidiousRegex =
  /^https?:\/\/(www\.)?(invidious\.io|yewtu\.be|invidious\.flokinet\.to|invidious\.nixnet\.xyz|invidious\.privacydev\.net|invidious\.kavin\.rocks|invidious\.tux\.pizza|invidious\.projectsegfau\.lt|invidious\.riverside\.rocks|invidious\.busa\.co|invidious\.tinfoil-hat\.net|invidious\.jotoma\.de|invidious\.fdn\.fr|invidious\.mastodon\.host|invidious\.lelux\.fi|invidious\.mint\.lgbt|invidious\.fdn\.fr|invidious\.lelux\.fi|invidious\.mint\.lgbt|invidious\.nixnet\.xyz|invidious\.privacydev\.net|invidious\.kavin\.rocks|invidious\.tux\.pizza|invidious\.projectsegfau\.lt|invidious\.riverside\.rocks|invidious\.busa\.co|invidious\.tinfoil-hat\.net|invidious\.jotoma\.de|invidious\.fdn\.fr|invidious\.mastodon\.host|invidious\.lelux\.fi|invidious\.mint\.lgbt)\/watch\?v=([a-zA-Z0-9_-]{11})/;

router.get("/info", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req, true);

    if (!userId) {
      // A site-banned user's restricted session: the client shows the ban page.
      if (req.session.siteBan) {
        res.send({ siteBanned: true });
        return;
      }
      res.send({ guestSignupsEnabled: await guestSignupsEnabled() });
      return;
    }

    var user = await redis.getUserInfo(userId);

    if (!user) {
      res.send({});
      return;
    }

    // These four are independent of each other, so issue them together rather
    // than as four sequential round trips — this endpoint gates the client's
    // first render, so its latency lands directly on page load time.
    const [inGame, userPerms, isDonor, userDb] = await Promise.all([
      redis.getActiveGameId(user.id),
      redis.getUserPermissions(userId),
      redis.userInDonorGroup(userId),
      // Coin balance comes straight from the database to guarantee consistency
      // with the shop.
      models.User.findOne({ id: userId })
        .select("coins tutorialCompleted joined guest guestGamesPlayed")
        .lean(),
    ]);

    const perms = userPerms || {};
    user.csrf = req.session.user.csrf;
    user.inGame = inGame || false;
    user.rank = String(perms.rank || 0);
    user.perms = perms.perms || {};
    user.isDonor = isDonor;
    user.coins = userDb ? userDb.coins : 0;
    user.tutorialCompleted = !!(userDb && userDb.tutorialCompleted);
    user.guest = !!(userDb && userDb.guest);
    user.wrappedEnabled = !!process.env.WRAPPED_PATH && !user.guest;
    user.wrappedBannerYear = user.wrappedEnabled
      ? await wrapped.lobbyYear(userId).catch((error) => {
          // A missing recap file must not prevent sign-in.
          logger.warn(error);
          return null;
        })
      : null;
    user.guestGamesPlayed = (userDb && userDb.guestGamesPlayed) || 0;
    user.guestLimit = constants.guestGameLimit;
    user.guestSignupsEnabled = await guestSignupsEnabled();
    // Soft tutorial prompt: accounts created since the tutorial shipped,
    // including guests, who can play the same skippable tutorial.
    user.tutorialPrompt =
      !user.tutorialCompleted &&
      !!userDb &&
      Number(userDb.joined) >= constants.tutorialPromptSince;

    delete user.status;

    res.send(user);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load user info. Please refresh and try again.");
  }
});

router.get("/me/wrapped", async function (req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    const id = await routeUtils.verifyLoggedIn(req, true);
    if (!id || req.devApi) return res.sendStatus(403);
    if (!(await routeUtils.rateLimit(id, "wrapped", res))) return;
    const data = await wrapped.load(id, models);
    if (!data) return res.status(204).end();
    res.json(data);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load your Wrapped.");
  }
});

router.get("/me/favorite-roles", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var user = await models.User.findOne({ id: userId, deleted: false })
      .select("favoriteRoles -_id")
      .lean();
    res.send(user?.favoriteRoles ?? []);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load favorite roles. Please refresh and try again.");
  }
});

router.post("/role-favorite", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var roleId = String(req.body.id || "").trim();
    if (!roleId || !roleId.includes(":")) {
      res.status(400);
      res.send("Invalid role id.");
      return;
    }
    if (!(await routeUtils.rateLimit(userId, "favRole", res))) return;

    var user = await models.User.findOne({ id: userId, deleted: false })
      .select("favoriteRoles -_id");
    if (!user) {
      errors.notFound(res, "User not found.");
      return;
    }
    var list = user.favoriteRoles || [];
    var idx = list.indexOf(roleId);
    if (idx !== -1) {
      list.splice(idx, 1);
    } else {
      if (list.length >= (constants.maxFavRoles || 100)) {
        res.status(400);
        res.send(
          "You may only favorite a maximum of " +
            (constants.maxFavRoles || 100) +
            " roles."
        );
        return;
      }
      list.push(roleId);
    }
    await models.User.updateOne(
      { id: userId },
      { $set: { favoriteRoles: list } }
    );
    res.send(list);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not favorite role. Please try again.");
  }
});

router.get("/leaderboard", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var leadingKarmaUsers = await redis.getLeaderBoardStat("karma");
    var leadingKudosUsers = await redis.getLeaderBoardStat("kudos");
    var leadingStatsUsers = await redis.getLeaderBoardStat("winRate");
    var leadingAchievementUsers = await redis.getLeaderBoardStat(
      "achievementCount"
    );
    var leadingDailyChallengesUsers = await redis.getLeaderBoardStat(
      "dailyChallengesCompleted"
    );

    res.send({
      leadingKarmaUsers: leadingKarmaUsers,
      leadingKudosUsers: leadingKudosUsers,
      leadingStatsUsers: leadingStatsUsers,
      leadingAchievementUsers: leadingAchievementUsers,
      leadingDailyChallengesUsers: leadingDailyChallengesUsers,
    });
  } catch (e) {
    logger.error(e);
    res.send([]);
  }
});

router.get("/searchName", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var query = routeUtils.escapeRegExp(req.query.query || "");
    var candidates = await models.User.aggregate([
      {
        $match: {
          name: new RegExp(query, "i"),
          deleted: false,
        },
      },
      {
        $addFields: {
          _prefixMatch: {
            $regexMatch: {
              input: "$name",
              regex: `^${query}`,
              options: "i",
            },
          },
          _nameLength: { $strLenCP: "$name" },
        },
      },
      { $sort: { _prefixMatch: -1, _nameLength: 1, name: 1 } },
      { $limit: constants.mainUserSearchAmt * 3 },
      {
        $project: {
          id: 1,
          name: 1,
          avatar: 1,
          _prefixMatch: 1,
          _nameLength: 1,
          _id: 0,
        },
      },
    ]);

    await Promise.all(
      candidates.map(async (user) => {
        user.status = await redis.getUserStatus(user.id);
      })
    );

    candidates.sort((a, b) => {
      const aOnline = a.status && a.status !== "offline" ? 1 : 0;
      const bOnline = b.status && b.status !== "offline" ? 1 : 0;
      if (aOnline !== bOnline) return bOnline - aOnline;
      if (a._prefixMatch !== b._prefixMatch) return a._prefixMatch ? -1 : 1;
      if (a._nameLength !== b._nameLength) return a._nameLength - b._nameLength;
      return a.name.localeCompare(b.name);
    });

    var users = candidates.slice(0, constants.mainUserSearchAmt).map((u) => ({
      id: u.id,
      name: u.name,
      avatar: u.avatar,
      status: u.status,
    }));

    res.send(users);
  } catch (e) {
    logger.error(e);
    res.send([]);
  }
});

router.get("/online", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var users = await redis.getOnlineUsersInfo(100);
    res.send(users);
  } catch (e) {
    logger.error(e);
    res.send([]);
  }
});

router.get("/newest", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var last = Number(req.query.last);
    var first = Number(req.query.first);

    var users = await routeUtils.modelPageQuery(
      models.User,
      {},
      "joined",
      last,
      first,
      "id name avatar joined -_id",
      constants.newestUsersPageSize
    );

    res.send(users);
  } catch (e) {
    logger.error(e);
    res.send([]);
  }
});

router.get("/guest-flags", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    const raw = typeof req.query.ids === "string" ? req.query.ids : "";
    const ids = [
      ...new Set(
        raw
          .split(",")
          .map((id) => id.trim())
          .filter((id) => id.length > 0 && id.length <= 64)
      ),
    ].slice(0, 200);

    if (ids.length === 0) {
      res.send({ guests: [] });
      return;
    }

    const guests = await models.User.find({
      id: { $in: ids },
      guest: true,
      deleted: false,
    })
      .select("id -_id")
      .lean();

    res.send({ guests: guests.map((user) => user.id) });
  } catch (e) {
    logger.error(e);
    res.send({ guests: [] });
  }
});

router.get("/avatar-shapes", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    const raw = typeof req.query.ids === "string" ? req.query.ids : "";
    const ids = [
      ...new Set(
        raw
          .split(",")
          .map((id) => id.trim())
          .filter((id) => id.length > 0 && id.length <= 64)
      ),
    ].slice(0, 200);

    if (ids.length === 0) {
      res.send({ squares: [] });
      return;
    }

    const squares = await models.User.find({
      id: { $in: ids },
      deleted: false,
      "settings.avatarShape": "square",
    })
      .select("id -_id")
      .lean();

    res.send({ squares: squares.map((user) => user.id) });
  } catch (e) {
    logger.error(e);
    res.send({ squares: [] });
  }
});

router.get("/flagged", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var last = Number(req.query.last);
    var first = Number(req.query.first);
    var perm = "viewFlagged";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    var users = await routeUtils.modelPageQuery(
      models.User,
      { flagged: true },
      "joined",
      last,
      first,
      "id name avatar joined -_id",
      constants.newestUsersPageSize
    );

    res.send(users);
  } catch (e) {
    logger.error(e);
    res.send([]);
  }
});

router.post("/online", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req, true);

    if (userId) redis.updateUserOnline(userId);

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    res.sendStatus(200);
  }
});

router.get("/:id/rating-history", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    const userId = await resolveUserId(String(req.params.id));
    if (!userId) {
      res.status(404).send("User not found.");
      return;
    }
    const user = await models.User.findOne({ id: userId, deleted: false })
      .select("id settings skillRating -_id")
      .lean();
    if (!user) {
      res.status(404).send("User not found.");
      return;
    }
    if (user.settings?.hideStatistics) {
      res.send({
        userId,
        minRatedGames: MIN_RATED_GAMES,
        points: [],
        current: null,
      });
      return;
    }
    const points = await models.SkillRatingHistory.find({ userId })
      .select("endTime mu sigma conservativeRank muDelta -_id")
      .sort({ endTime: 1 })
      .lean();
    const effective = skillRatingModule.getEffectiveSkillRating(
      user.skillRating || {}
    );
    const round = (value) => Number(Number(value || 0).toFixed(4));
    res.send({
      userId,
      minRatedGames: MIN_RATED_GAMES,
      provisional: skillRatingModule.isProvisionalRating(user.skillRating || {}),
      points: points.map((point) => ({
        t: point.endTime,
        mu: round(point.mu),
        sigma: round(point.sigma),
        r: round(point.conservativeRank),
        d: round(point.muDelta),
      })),
      current:
        points.length > 0
          ? {
              mu: round(effective.mu),
              sigma: round(effective.sigma),
              r: round(effective.conservativeRank),
              t: points[points.length - 1].endTime,
              gamesPlayed: effective.gamesPlayed,
            }
          : null,
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load rating history.");
  }
});

router.get("/:id/profile", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var reqUserId = await routeUtils.verifyLoggedIn(req, true);
    var userId = String(req.params.id);

    // First try to find user by ID
    var userById = await models.User.findOne({
      id: userId,
      deleted: false,
    }).select("id -_id");

    // If not found by ID, try to find by vanity URL
    if (!userById) {
      const vanityUrl = await models.VanityUrl.findOne({
        url: userId,
      }).select("userId -_id");

      if (!vanityUrl) {
        // Check if this was a recently deleted vanity URL
        const deletedVanityUserId = await redis.getDeletedVanityUrlUserId(
          userId
        );
        if (deletedVanityUserId) {
          // Redirect to the user's ID instead
          userId = deletedVanityUserId;
        } else {
          res.status(404);
          res.send("User not found.");
          return;
        }
      } else {
        const userByVanity = await models.User.findOne({
          id: vanityUrl.userId,
          deleted: false,
        }).select("id -_id");

        if (!userByVanity) {
          res.status(404);
          res.send("User not found.");
          return;
        }

        userId = userByVanity.id;
      }
    }

    var isSelf = reqUserId == userId;
    var user = await models.User.findOne({ id: userId, deleted: false })
      .select(
        "id name avatar guest profileBackground settings wins losses kudos karma points pointsNegative championshipPoints achievements bio pronouns banner bannerExt setups games numFriends stats lastActive joined favoriteRoles roleIconCredits skillRating _id"
      )
      .populate({
        path: "setups",
        select:
          "id gameType name closed useRoleGroups roleGroupSizes count roles total -_id",
        options: {
          limit: constants.userSetupsPerPage,
        },
      })
      .populate({
        path: "games",
        select:
          "id setup lobby endTime private broken ranked competitive spectating anonymousGame users players winners playerIdMap -_id",
        ...(reqUserId ? {} : { match: publicProfileGameFilter }),
        populate: {
          path: "setup",
          select:
            "id gameType name closed useRoleGroups roleGroupSizes count roles total -_id",
        },
        options: {
          sort: "-endTime",
          limit: constants.userGamesPerPage,
        },
      });

    if (!user) {
      errors.notFound(res, "Unable to load profile info.");
      return;
    }

    user = user.toJSON();

    const rawSkillRating = user.skillRating || {
      mu: skillRatingModule.DEFAULT_MU,
      sigma: skillRatingModule.DEFAULT_SIGMA,
      gamesPlayed: 0,
      lastRatedAt: 0,
    };
    const ratedGames = rawSkillRating.gamesPlayed ?? 0;

    if (user.settings?.hideStatistics) {
      // Previously this whole block was skipped for hidden-statistics users, so
      // their raw mu/sigma/conservativeRank shipped to every client regardless.
      delete user.skillRating;
    } else if (ratedGames >= MIN_RATED_GAMES) {
      // Rank/tier come from the same standings as modules/hallOfFame.js so the
      // profile and leaderboard always agree.
      const [standings, effective] = await Promise.all([
        skillRatingModule.getRatedStandings(),
        Promise.resolve(skillRatingModule.getEffectiveSkillRating(rawSkillRating)),
      ]);
      const standing = standings.find((entry) => entry.userId === userId);
      user.skillRating = {
        mu: effective.mu,
        sigma: effective.sigma,
        conservativeRank: effective.conservativeRank,
        gamesPlayed: ratedGames,
        required: MIN_RATED_GAMES,
        provisional: false,
        rank: standing?.rank ?? null,
        tier: standing?.tier ?? "Unranked",
        lastRatedAt: effective.lastRatedAt || null,
      };
    } else if (skillRatingModule.isProvisionalRating(rawSkillRating)) {
      // Under the leaderboard threshold but has at least one rated game: show
      // the rating as provisional, without a rank or tier.
      const effective = skillRatingModule.getEffectiveSkillRating(rawSkillRating);
      user.skillRating = {
        mu: effective.mu,
        sigma: effective.sigma,
        conservativeRank: effective.conservativeRank,
        gamesPlayed: ratedGames,
        required: MIN_RATED_GAMES,
        provisional: true,
        rank: null,
        tier: null,
        lastRatedAt: effective.lastRatedAt || null,
      };
    } else {
      // Not rated yet: send the progress counter and nothing else. The client must
      // not substitute the profile's total game count here -- that counts every
      // game ever played, including unranked and pre-rating-system games, so a
      // veteran can sit at thousands of games with zero rated ones.
      user.skillRating = {
        gamesPlayed: ratedGames,
        required: MIN_RATED_GAMES,
        provisional: false,
        tier: null,
        rank: null,
      };
    }

    user.groups = (await redis.getBasicUserInfo(userId)).groups;
    user.maxFriendsPage =
      Math.ceil(user.numFriends / constants.friendsPerPage) || 1;

    var userMongoId = user._id;
    delete user._id;

    // Compute win/loss for each game
    user.games = (user.games || []).map((game) => {
      let won = null;
      if (!game.broken && game.winners && game.winners.length > 0) {
        const userIdx = (game.users || []).findIndex(
          (u) => u && u.toString() === userMongoId.toString()
        );
        if (userIdx !== -1 && game.players && game.players[userIdx]) {
          won = game.winners.includes(game.players[userIdx]);
        }
      }
      const reviewable = canReviewGame(game, reqUserId);
      const { users, players, winners, playerIdMap, ...rest } = game;
      return { ...rest, won, reviewable };
    });

    const totalSetups = await models.Setup.countDocuments({
      creator: userMongoId,
    });
    user.maxSetupsPage =
      Math.max(
        Math.ceil(totalSetups / (constants.userSetupsPerPage || 1)),
        1
      ) || 1;
    user.totalSetups = totalSetups;

    const totalGames = await models.Game.countDocuments({
      users: userMongoId,
      ...(reqUserId ? {} : publicProfileGameFilter),
    });
    user.maxGamesPage =
      Math.max(Math.ceil(totalGames / (constants.userGamesPerPage || 1)), 1) ||
      1;
    user.totalGames = totalGames;

    var allStats = dbStats.allStats();
    user.stats = user.stats || allStats;
    dbStats.normalizeUserStats(user.stats);

    var archivedGames = await models.ArchivedGame.find({ user: userMongoId })
      .select("game description")
      .populate({
        path: "game",
        select:
          "id setup lobby endTime private broken ranked competitive spectating anonymousGame users players winners playerIdMap -_id",
        ...(reqUserId ? {} : { match: publicProfileGameFilter }),
        populate: {
          path: "setup",
          select:
            "id gameType name closed useRoleGroups roleGroupSizes count roles total -_id",
        },
        options: {
          sort: "-endTime",
          limit: constants.maxArchivedGamesMax,
        },
      });
    user.archivedGames = archivedGames
      .filter((item) => item.game)
      .map((item) => {
        const game = item.game._doc;
        let won = null;
        if (!game.broken && game.winners && game.winners.length > 0) {
          const userIdx = (game.users || []).findIndex(
            (u) => u && u.toString() === userMongoId.toString()
          );
          if (userIdx !== -1 && game.players && game.players[userIdx]) {
            won = game.winners.includes(game.players[userIdx]);
          }
        }
        const reviewable = canReviewGame(game, reqUserId);
        const { users, players, winners, playerIdMap, ...rest } = game;
        return {
          ...rest,
          won,
          reviewable,
          description: item.description,
          status: "Finished",
        };
      });

    // Fetch stamps sorted by creation time to preserve acquisition order
    var stampQuery = isSelf ? { userId } : { userId, hidden: { $ne: true } };
    var stamps = await models.Stamp.find(stampQuery)
      .select("gameType role borderType hidden _id createdAt")
      .sort("createdAt")
      .lean();

    // Aggregate by gameType:role, preserving first-occurrence order.
    // borderType per group is the highest tier present (c > r > u).
    const TIER_RANK = { u: 0, r: 1, c: 2 };
    const maxTier = (a, b) =>
      (TIER_RANK[b] ?? 0) > (TIER_RANK[a] ?? 0) ? b : a;
    var visibleOrder = [];
    var visibleGroups = {};
    var hiddenOrder = [];
    var hiddenGroups = {};
    var stampDetails = [];

    for (var s of stamps) {
      var stampKey = `${s.gameType}:${s.role}`;
      var bt = s.borderType || "u";
      if (s.hidden) {
        if (!hiddenGroups[stampKey]) {
          hiddenGroups[stampKey] = {
            gameType: s.gameType,
            role: s.role,
            count: 0,
            borderType: "u",
          };
          hiddenOrder.push(stampKey);
        }
        hiddenGroups[stampKey].count++;
        hiddenGroups[stampKey].borderType = maxTier(
          hiddenGroups[stampKey].borderType,
          bt
        );
      } else {
        if (!visibleGroups[stampKey]) {
          visibleGroups[stampKey] = {
            gameType: s.gameType,
            role: s.role,
            count: 0,
            borderType: "u",
          };
          visibleOrder.push(stampKey);
        }
        visibleGroups[stampKey].count++;
        visibleGroups[stampKey].borderType = maxTier(
          visibleGroups[stampKey].borderType,
          bt
        );
      }
      if (isSelf) {
        stampDetails.push({
          id: s._id,
          gameType: s.gameType,
          role: s.role,
          borderType: bt,
          hidden: s.hidden,
        });
      }
    }

    user.stamps = visibleOrder.map((k) => visibleGroups[k]);
    if (isSelf) {
      user.hiddenStamps = hiddenOrder.map((k) => hiddenGroups[k]);
      user.stampDetails = stampDetails;

      // Locked stamp ids + per-roleKey locked counts from active trades.
      const activeTrades = await models.StampTrade.find({
        $or: [{ initiatorId: userId }, { recipientId: userId }],
        status: { $in: ["PENDING_RESPONSE", "PENDING_CONFIRMATION"] },
      }).select(
        "initiatorId initiatorStamp initiatorGameType initiatorRole recipientId recipientStamp recipientGameType recipientRole"
      );

      const lockedStampIds = [];
      const lockedCountsByRoleKey = {};
      const incrementLocked = (gameType, role) => {
        if (!gameType || !role) return;
        const k = `${gameType}:${role}`;
        lockedCountsByRoleKey[k] = (lockedCountsByRoleKey[k] || 0) + 1;
      };
      for (const t of activeTrades) {
        if (t.initiatorId === userId && t.initiatorStamp) {
          lockedStampIds.push(String(t.initiatorStamp));
          incrementLocked(t.initiatorGameType, t.initiatorRole);
        }
        if (t.recipientId === userId && t.recipientStamp) {
          lockedStampIds.push(String(t.recipientStamp));
          incrementLocked(t.recipientGameType, t.recipientRole);
        }
      }
      user.lockedStampIds = lockedStampIds;
      user.lockedCountsByRoleKey = lockedCountsByRoleKey;

      // All active trades involving this user.
      const pendingTrades = await models.StampTrade.find({
        $or: [{ initiatorId: userId }, { recipientId: userId }],
        status: { $in: ["PENDING_RESPONSE", "PENDING_CONFIRMATION"] },
      }).sort({ updatedAt: -1 });
      const pendingConfirmationTrades = [];
      for (const t of pendingTrades) {
        const isInitiator = t.initiatorId === userId;
        const otherUserId = isInitiator ? t.recipientId : t.initiatorId;
        const otherUser = await models.User.findOne({
          id: otherUserId,
        }).select("id name avatar");
        // Whose turn is it?
        // PENDING_RESPONSE: recipient needs to respond.
        // PENDING_CONFIRMATION: depends on whether auto-responded.
        //   Auto-responded (profile trade): recipient confirms.
        //   Normal: initiator confirms.
        const autoResponded = !!t.expiresAt;
        const waitingOnYou =
          (t.status === "PENDING_RESPONSE" && !isInitiator) ||
          (t.status === "PENDING_CONFIRMATION" && autoResponded && !isInitiator) ||
          (t.status === "PENDING_CONFIRMATION" && !autoResponded && isInitiator);
        pendingConfirmationTrades.push({
          id: t.id,
          initiatorGameType: t.initiatorGameType,
          initiatorRole: t.initiatorRole,
          recipientGameType: t.recipientGameType,
          recipientRole: t.recipientRole,
          other: otherUser
            ? {
                id: otherUser.id,
                name: otherUser.name,
                avatar: otherUser.avatar,
              }
            : null,
          isInitiator,
          status: t.status,
          waitingOnYou,
          updatedAt: t.updatedAt,
        });
      }
      user.pendingConfirmationTrades = pendingConfirmationTrades;
    }

    var karmaInfo = { voteCount: user.karma, vote: 0 };
    var karmaVote = reqUserId
      ? await models.KarmaVote.findOne({
          voterId: reqUserId,
          targetId: userId,
        })
      : null;
    if (karmaVote) {
      karmaInfo.vote = karmaVote.direction;
    }
    user.karmaInfo = karmaInfo;
    user.achievements = user.achievements;
    const trophies = await models.Trophy.find({
      ownerId: userId,
      revoked: { $ne: true },
    })
      .populate("owner", "id name avatar vanityUrl")
      .select("id name ownerId owner type createdAt -_id")
      .sort("-createdAt")
      .lean();
    user.trophies = (trophies || []).map((trophy) => ({
      id: trophy.id,
      name: trophy.name,
      ownerId: trophy.ownerId,
      type: trophy.type || "silver", // Default to silver for backward compatibility
      owner: trophy.owner
        ? {
            id: trophy.owner.id,
            name: trophy.owner.name,
            avatar: trophy.owner.avatar,
            vanityUrl: trophy.owner.vanityUrl,
          }
        : null,
      createdAt: trophy.createdAt,
    }));
    if (isSelf) {
      var friendRequests = await models.FriendRequest.find({ targetId: userId })
        .select("userId user")
        .populate("user", "id name avatar guest");

      // Add vanity URLs to friend requests — one indexed $in lookup rather than
      // one query per request.
      const requestVanityUrls = await models.VanityUrl.find({
        userId: { $in: friendRequests.map((req) => req.user.id) },
      })
        .select("url userId -_id")
        .lean();

      const requestVanityUrlByUserId = new Map(
        requestVanityUrls.map((vanityUrl) => [vanityUrl.userId, vanityUrl.url])
      );

      user.friendRequests = friendRequests.map((req) => ({
        ...req.user.toJSON(),
        vanityUrl: requestVanityUrlByUserId.get(req.user.id),
      }));
    } else user.friendRequests = [];

    for (let game of user.games)
      if (game.status == null) game.status = "Finished";

    var inGame = await redis.inGame(userId);
    var game;

    if (inGame) game = await redis.getGameInfo(inGame);

    if (game && !game.settings.private) {
      game.settings.setup = await models.Setup.findOne({
        id: game.settings.setup,
      }).select(
        "id gameType name roles closed useRoleGroups roleGroupSizes count total -_id"
      );
      game.settings.setup = game.settings.setup.toJSON();

      game = {
        id: game.id,
        setup: {
          id: game.settings.setup.id,
          gameType: game.settings.setup.gameType,
          name: game.settings.setup.name,
          closed: game.settings.setup.closed,
          useRoleGroups: game.settings.setup.useRoleGroups,
          roleGroupSizes: game.settings.setup.roleGroupSizes,
          count: game.settings.setup.count,
          roles: game.settings.setup.roles,
          total: game.settings.setup.total,
        },
        players: game.players.length,
        status: game.status,
        scheduled: game.settings.scheduled,
        spectating: game.settings.spectating,
        lobbyName: game.settings.lobbyName,
        ranked: game.settings.ranked,
        competitive: game.settings.competitive,
      };

      user.games.unshift(game);
    }

    user.love = await models.Love.findOne({ userId })
      .select("loveId type")
      .populate({
        path: "love",
        select: "id name avatar -_id",
      });

    if (user.love !== null) {
      user.love = user.love.toJSON();
      user.love.love.type = user.love.type;
      user.love = user.love.love;

      if (reqUserId && !isSelf && user.love.type === "Lover") {
        var docSave = await models.DocSave.find({
          $or: [
            { $and: [{ userId: userId }, { saverId: reqUserId }] },
            { $and: [{ userId: reqUserId }, { saverId: userId }] },
          ],
        });
        if (docSave.length > 0) {
          user.saved = true;
        }
      }
    } else {
      user.love = {};
    }

    user.currentLove = reqUserId
      ? await models.Love.findOne({ userId: reqUserId }).select(
          "userId loveId type -_id"
        )
      : null;

    if (!user.settings) user.settings = {};

    if (user.settings.hideStatistics) {
      delete user.stats;
      delete user.skillRating;
    }
    if (user.settings.hideKarma) {
      delete user.karmaInfo;
    }
    if (user.settings.hidePointsNegative) {
      delete user.pointsNegative;
    }
    // Hide join date if user has setting enabled, unless viewer is the profile owner or has seeModPanel permission
    if (user.settings.hideJoinDate && !isSelf) {
      const hasPermission = reqUserId
        ? await redis.hasPermission(reqUserId, "seeModPanel")
        : false;
      if (!hasPermission) {
        delete user.joined;
      }
    }

    user.isFriendRequested = false;
    user.isFriend = false;
    if (reqUserId && !isSelf) {
      user.isFriendRequested =
        reqUserId &&
        (await models.FriendRequest.findOne({
          userId: reqUserId,
          targetId: userId,
        })) != null;

      user.isFriend =
        reqUserId &&
        (await models.Friend.findOne({
          userId: reqUserId,
          friendId: userId,
        })) != null;
    }

    user.pokeStatus = { status: "none" };
    if (reqUserId && !isSelf && user.isFriend) {
      const pair = pokePairIds(reqUserId, userId);
      const poke = await models.Poke.findOne(pair);
      if (poke) {
        if (poke.status === "pending" && !isPokeExpired(poke)) {
          user.pokeStatus = poke.to === reqUserId
            ? { status: "pending_received", count: poke.count }
            : { status: "pending_sent", count: poke.count };
        } else if (poke.status === "dismissed" && isDismissCooldownActive(poke) && poke.from === reqUserId) {
          user.pokeStatus = { status: "cooldown" };
        }
      }
    }
    user.pokesDisabled = (!isSelf && user.settings?.disablePokes) || false;

    user.isLove = false;
    user.isMarried = false;
    if (Object.keys(user.love).length !== 0) {
      if (user.love.type === "Married") {
        user.isMarried = true;
      } else if (user.love.type === "Lover") {
        if (reqUserId) {
          user.isMarried =
            reqUserId &&
            (await models.LoveRequest.findOne({
              userId: reqUserId,
              targetId: userId,
              type: "Married",
            })) != null;
        }
        if (!user.isMarried) {
          user.isLove = true;
        }
      }
    } else if (reqUserId) {
      user.isLove =
        (await models.LoveRequest.findOne({
          userId: reqUserId,
          targetId: userId,
          type: "Lover",
        })) != null;
    }

    // Add online status, last active time, and inGame status
    user.status = await redis.getUserStatus(userId);
    user.lastActive = user.lastActive;
    user.inGame = inGame;

    // Add vanity URL if exists
    const vanityUrl = await models.VanityUrl.findOne({
      userId: userId,
    }).select("url -_id");

    if (vanityUrl) {
      user.vanityUrl = vanityUrl.url;
    }

    // Add family data if user belongs to a family
    const inFamily = await models.InFamily.findOne({
      user: userMongoId,
    }).populate({
      path: "family",
      select: "id name avatar -_id",
    });

    if (inFamily && inFamily.family) {
      user.family = {
        id: inFamily.family.id,
        name: inFamily.family.name,
        avatar: inFamily.family.avatar,
      };
    } else {
      user.family = null;
    }

    if (isSelf) {
      const incomingPokes = await models.Poke.find({ to: userId, status: "pending" }).lean();
      user.incomingPokes = [];
      for (const poke of incomingPokes) {
        if (isPokeExpired(poke)) continue;
        const sender = await models.User.findOne({ id: poke.from, deleted: false })
          .select("id name avatar settings -_id");
        if (sender && !sender.settings?.disablePokes) {
          user.incomingPokes.push({
            from: { id: sender.id, name: sender.name, avatar: sender.avatar },
            count: poke.count,
            updatedAt: poke.updatedAt,
          });
        }
      }
    }

    // Fetch player stock info if they are IPOed
    const playerStock = await models.PlayerStock.findOne({ userId, isIpoed: true }).lean().exec();
    if (playerStock) {
      const buyPrice = stockMarket.getBuyPrice(playerStock.shareSupply, 1).total;
      const sellPrice = stockMarket.getSellPrice(playerStock.shareSupply, 1).total;
      
      const transactions = await models.StockTransaction.find({ subjectId: userId })
        .sort({ createdAt: -1 })
        .limit(10)
        .select("price shares type")
        .lean()
        .exec();
      
      let supply = playerStock.shareSupply;
      const history = [];
      for (const tx of transactions) {
        history.push(stockMarket.calculatePrice(supply));
        if (tx.type === "buy") {
          supply = Math.max(1, supply - (tx.shares || 0));
        } else if (tx.type === "sell") {
          supply += (tx.shares || 0);
        }
      }
      history.push(stockMarket.calculatePrice(supply));
      history.reverse();
 
      user.stockInfo = {
        isIpoed: true,
        shareSupply: playerStock.shareSupply,
        marketCap: playerStock.shareSupply * stockMarket.calculatePrice(playerStock.shareSupply),
        buyPrice,
        sellPrice,
        priceHistory: history,
        sharesOwned: 0,
        dividendsPaidOut: playerStock.dividendsPaidOut || 0
      };
      if (reqUserId) {
        const holding = await models.Shareholder.findOne({ subjectId: userId, holderId: reqUserId }).select("sharesOwned").lean().exec();
        user.stockInfo.sharesOwned = holding ? holding.sharesOwned : 0;
      }
    } else {
      user.stockInfo = null;
    }

    res.send(user);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load profile info. Please refresh and try again.");
  }
});

router.post("/karma", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var targetId = String(req.body.targetId);
    var perm = "vote";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) {
      return;
    }

    var user = await models.User.findOne({
      id: targetId,
      deleted: false,
    }).select("-_id");

    if (!user) {
      errors.notFound(res, "Unable to find user.");
      return;
    }

    if (!(await routeUtils.rateLimit(userId, "vote", res))) return;

    var direction = Number(req.body.direction);

    if (direction != 1 && direction != -1) {
      errors.badRequest(res, "Bad vote direction");
      return;
    }

    var vote = await models.KarmaVote.findOne({
      voterId: userId,
      targetId: targetId,
    });

    if (!vote) {
      vote = new models.KarmaVote({
        voterId: userId,
        targetId: targetId,
        direction: direction,
      });
      await vote.save();

      await models.User.updateOne(
        { id: targetId },
        { $inc: { karma: direction } }
      ).exec();

      res.send(String(direction));
    } else if (vote.direction != direction) {
      await models.KarmaVote.updateOne(
        { voterId: userId, targetId: targetId },
        { $set: { direction: direction } }
      ).exec();

      await models.User.updateOne(
        { id: targetId },
        { $inc: { karma: 2 * direction } }
      ).exec();

      res.send(String(direction));
    } else {
      await models.KarmaVote.deleteOne({
        voterId: userId,
        targetId: targetId,
      }).exec();

      await models.User.updateOne(
        { id: targetId },
        { $inc: { karma: -1 * direction } }
      ).exec();

      res.send("0");
    }
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not record vote. Please try again.");
  }
});

router.get("/:id/love", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    const reqUserId = await routeUtils.verifyLoggedIn(req, true);
    if (!reqUserId) {
      res.status(401).send("You must be logged in to view this.");
      return;
    }

    const identifier = String(req.params.id);
    const userId = await resolveUserId(identifier);

    if (!userId) {
      res.status(404);
      res.send("User not found.");
      return;
    }

    var love = await models.Love.findOne({ userId })
      .select("loveId type")
      .populate({
        path: "love",
        select: "id name avatar -_id",
      });

    if (love) {
      love = love.toJSON();
      love.love.type = love.type;

      res.send(love.love);
    } else {
      res.send({});
    }
  } catch (e) {
    logger.error(e);
    res.send("Unable to load love.");
  }
});

router.get("/:id/friends", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    const identifier = String(req.params.id);
    const userId = await resolveUserId(identifier);

    if (!userId) {
      res.status(404);
      res.send("User not found.");
      return;
    }

    var last = Number(req.query.last);
    var first = Number(req.query.first);

    var friends = await routeUtils.modelPageQuery(
      models.Friend,
      { userId },
      "lastActive",
      last,
      first,
      "friendId friend lastActive -_id",
      constants.friendsPerPage,
      ["friend", "id name avatar guest -_id"]
    );

    friends = friends.map((friend) => friend.toJSON());

    // One query for every friend's vanity URL rather than one query per friend.
    // The userId index already exists, so this is a single indexed $in lookup.
    const vanityUrls = await models.VanityUrl.find({
      userId: { $in: friends.map((friend) => friend.friendId) },
    })
      .select("url userId -_id")
      .lean();

    const vanityUrlByUserId = new Map(
      vanityUrls.map((vanityUrl) => [vanityUrl.userId, vanityUrl.url])
    );

    friends = friends.map((friend) => ({
      ...friend.friend,
      lastActive: friend.lastActive,
      vanityUrl: vanityUrlByUserId.get(friend.friendId) ?? null,
    }));

    res.send(friends);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load friends. Please refresh and try again.");
  }
});

router.get("/:id/setups", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    const identifier = String(req.params.id);
    const userId = await resolveUserId(identifier);

    if (!userId) {
      res.status(404);
      res.send("User not found.");
      return;
    }

    const pageSize = constants.userSetupsPerPage || 5;
    const requestedPage = Number(req.query.page) || 1;

    const userDoc = await models.User.findOne({
      id: userId,
      deleted: false,
    }).select("setups");

    if (!userDoc) {
      res.status(404);
      res.send("User not found.");
      return;
    }

    const total = userDoc.setups?.length || 0;
    const maxPage = Math.max(Math.ceil(total / pageSize), 1);
    const sanitizedPage = Math.min(Math.max(requestedPage, 1), maxPage);
    const startIdx = (sanitizedPage - 1) * pageSize;
    const endIdx = startIdx + pageSize;
    const subsetIds = (userDoc.setups || []).slice(startIdx, endIdx);

    let setups = [];

    if (subsetIds.length > 0) {
      const fetchedSetups = await models.Setup.find({
        _id: { $in: subsetIds },
      })
        .select(
          "id gameType name closed useRoleGroups roleGroupSizes count roles total"
        )
        .lean();

      const setupMap = new Map(
        fetchedSetups.map((setup) => [String(setup._id), setup])
      );

      setups = subsetIds
        .map((id) => setupMap.get(String(id)))
        .filter(Boolean)
        .map((setup) => {
          const { _id, ...rest } = setup;
          return rest;
        });
    }

    res.send({
      setups,
      page: sanitizedPage,
      pages: maxPage,
      total,
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load setups. Please refresh and try again.");
  }
});

router.get("/:id/games", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    const reqUserId = await routeUtils.verifyLoggedIn(req, true);
    const identifier = String(req.params.id);
    const userId = await resolveUserId(identifier);

    if (!userId) {
      res.status(404);
      res.send("User not found.");
      return;
    }

    const pageSize = constants.userGamesPerPage || 5;
    const requestedPage = Number(req.query.page) || 1;

    const userDoc = await models.User.findOne({
      id: userId,
      deleted: false,
    }).select("_id");

    if (!userDoc) {
      res.status(404);
      res.send("User not found.");
      return;
    }

    const userMongoId = userDoc._id;
    const gameFilter = {
      users: userMongoId,
      ...(reqUserId ? {} : publicProfileGameFilter),
    };

    const total = await models.Game.countDocuments(gameFilter);

    const maxPage = Math.max(Math.ceil(total / pageSize), 1);
    const sanitizedPage = Math.min(Math.max(requestedPage, 1), maxPage);
    const skip = (sanitizedPage - 1) * pageSize;

    let games = [];

    if (total > 0) {
      games = await models.Game.find(gameFilter)
        .sort("-endTime")
        .skip(skip)
        .limit(pageSize)
        .select(
          "id setup lobby endTime private broken ranked competitive spectating anonymousGame status users players winners playerIdMap"
        )
        .populate({
          path: "setup",
          select:
            "id gameType name closed useRoleGroups roleGroupSizes count roles total -_id",
        })
        .lean();

      games = games.map((game) => {
        let won = null;
        if (!game.broken && game.winners && game.winners.length > 0) {
          const userIdx = (game.users || []).findIndex(
            (u) => u && u.toString() === userMongoId.toString()
          );
          if (userIdx !== -1 && game.players && game.players[userIdx]) {
            won = game.winners.includes(game.players[userIdx]);
          }
        }
        const reviewable = canReviewGame(game, reqUserId);
        const { users, players, winners, playerIdMap, ...rest } = game;
        return { ...rest, won, status: game.status || "Finished", reviewable };
      });
    }

    res.send({
      games,
      page: sanitizedPage,
      pages: maxPage,
      total,
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load games. Please refresh and try again.");
  }
});

router.get("/:id/reports", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    const reqUserId = await routeUtils.verifyLoggedIn(req, true);
    const identifier = String(req.params.id);
    const profileUserId = await resolveUserId(identifier);
    let isModViewer = false;

    if (!profileUserId) {
      res.status(404).send("User not found.");
      return;
    }

    // Check permissions: user must be viewing their own profile OR have seeModPanel permission
    if (reqUserId !== profileUserId) {
      if (!reqUserId) {
        res.status(401).send("You must be logged in to view reports.");
        return;
      }
      if (!(await routeUtils.verifyPermission(res, reqUserId, "seeModPanel"))) {
        return;
      }
      isModViewer = true;
    } else if (reqUserId) {
      // Mods viewing their own profile should still see linked-account history.
      isModViewer = await redis.hasPermission(reqUserId, "seeModPanel");
    }

    const reportUserIds = isModViewer
      ? Array.from(new Set(await routeUtils.getAltAccountIds(profileUserId)))
      : [profileUserId];

    // Fetch all completed reports for this user (including dismissed).
    // For mods, include reports across linked accounts.
    const reports = await models.Report.find({
      reportedUserId: { $in: reportUserIds },
      status: "complete",
    })
      .sort({ completedAt: -1 })
      .lean()
      .select(
        "id status completedAt finalRuling rule description createdAt reporterId gameId linkedViolationTicketId reportedUserId"
      );

    // Fetch all violation tickets for this user (excluding appealed ones).
    // For mods, include tickets across linked accounts.
    const violationTickets = await models.ViolationTicket.find({
      userId: { $in: reportUserIds },
      $or: [{ appealed: { $exists: false } }, { appealed: false }],
    })
      .sort({ createdAt: -1 })
      .lean();

    // Create a map of violation ticket ID to violation ticket
    const violationMap = {};
    const now = Date.now();
    for (const ticket of violationTickets) {
      violationMap[ticket.id] = {
        ...ticket,
        status:
          !ticket.activeUntil || ticket.activeUntil === 0
            ? "permanent"
            : ticket.activeUntil > now
            ? "active"
            : "expired",
      };
    }

    // Populate reporter names and add violation ticket info to reports
    const { getBasicUserInfo } = require("../modules/redis");
    for (const report of reports) {
      try {
        const reportedUserInfo = await getBasicUserInfo(report.reportedUserId);
        if (reportedUserInfo) {
          report.reportedUserName = reportedUserInfo.name;
          report.reportedUserAvatar = reportedUserInfo.avatar;
          report.reportedUserGuest = reportedUserInfo.guest === true;
        }

        const reporterInfo = await getBasicUserInfo(report.reporterId);
        if (reporterInfo) {
          report.reporterName = reporterInfo.name;
          report.reporterAvatar = reporterInfo.avatar;
          report.reporterGuest = reporterInfo.guest === true;
        }

        // Add violation ticket info if linked
        if (
          report.linkedViolationTicketId &&
          violationMap[report.linkedViolationTicketId]
        ) {
          report.violationTicket = violationMap[report.linkedViolationTicketId];
        }
        report.isLinkedAccountReport = report.reportedUserId !== profileUserId;
      } catch (e) {
        // Ignore errors fetching reporter info
      }
    }

    res.send({
      reports,
      linkedAccountIds: isModViewer ? reportUserIds : [profileUserId],
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load reports. Please refresh and try again.");
  }
});

// Fields of GET /api/user/:id/info that anyone logged in may see. Everything
// else in the cached user record (birthday, bdayChanged, blockedUsers, settings,
// dailyChallenges, itemsOwned, gold hearts, points, nameChanged,
// gamesPlayed, achievements, groups, perms, rank, inGame, csrf) is owner-only.
const PUBLIC_USER_INFO_FIELDS = [
  "id",
  "name",
  "avatar",
  "pronouns",
  "joined",
  "vanityUrl",
  "isBirthday",
];

function publicUserInfo(user, extra = {}) {
  const out = {};
  for (const key of PUBLIC_USER_INFO_FIELDS) {
    if (user[key] !== undefined) out[key] = user[key];
  }
  if (extra.status !== undefined) out.status = extra.status;
  if (extra.lastActive !== undefined) out.lastActive = extra.lastActive;
  return out;
}

router.get("/:id/info", async function (req, res) {
  try {
    const reqUserId = await routeUtils.verifyLoggedIn(req, true);
    if (!reqUserId) {
      res.status(401).send("You must be logged in to view this.");
      return;
    }

    const identifier = String(req.params.id);
    const userId = await resolveUserId(identifier);

    if (!userId) {
      res.status(404);
      res.send({
        name: "[not found]",
        avatar: false,
      });
      return;
    }

    var user = await redis.getUserInfo(userId);

    if (!user) {
      res.status(404);
      res.send({
        name: "[not found]",
        avatar: false,
      });
      return;
    }

    const isOwner = reqUserId === user.id;

    // Privacy: non-owners only get the public fields below (allowlist). The
    // only frontend caller for other users is ModActions (id, name, avatar);
    // the rest mirrors what the public profile already shows. The owner keeps
    // the full cached record.
    if (!isOwner) {
      const status = await redis.getUserStatus(user.id);
      const userDoc = await models.User.findOne({ id: user.id }).select(
        "lastActive -_id"
      );
      res.send(publicUserInfo(user, { status, lastActive: userDoc?.lastActive }));
      return;
    }

    user.csrf = req.session.user.csrf;
    user.inGame = await redis.inGame(user.id);
    user.perms = (await redis.getUserPermissions(req.params.id)) || {};
    user.rank = String(user.perms.rank || 0);
    user.perms = user.perms.perms || {};

    // Get online status and last active time
    user.status = await redis.getUserStatus(user.id);
    const userDoc = await models.User.findOne({ id: user.id }).select(
      "lastActive -_id"
    );
    user.lastActive = userDoc?.lastActive;

    res.send(user);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not get user. Please refresh and try again.");
  }
});

router.get("/:id/nameHistory", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var reqUserId = await routeUtils.verifyLoggedIn(req, true);
    var userId = String(req.params.id);

    // Only admins and moderators can view name history
    if (reqUserId) {
      const hasPermission = await redis.hasPermission(reqUserId, "seeModPanel");
      if (!hasPermission) {
        res.status(403);
        res.send("You do not have permission to view name history.");
        return;
      }
    } else {
      res.status(401);
      res.send("You must be logged in to view name history.");
      return;
    }

    // Resolve userId (could be ID or vanity URL)
    const userById = await models.User.findOne({
      id: userId,
      deleted: false,
    }).select("id -_id");

    if (!userById) {
      const vanityUrl = await models.VanityUrl.findOne({
        url: userId,
      }).select("userId -_id");

      if (vanityUrl) {
        const userByVanity = await models.User.findOne({
          id: vanityUrl.userId,
          deleted: false,
        }).select("id -_id");

        if (userByVanity) {
          userId = userByVanity.id;
        } else {
          res.status(404);
          res.send("User not found.");
          return;
        }
      } else {
        res.status(404);
        res.send("User not found.");
        return;
      }
    }

    // Get user with name history
    const user = await models.User.findOne({
      id: userId,
      deleted: false,
    })
      .select("id name previousNames -_id")
      .lean();

    if (!user) {
      res.status(404);
      res.send("User not found.");
      return;
    }

    // Format name history: include current name and all previous names
    const nameHistory = [];

    // Add current name first
    nameHistory.push({
      name: user.name,
      changedAt: null, // Current name has no change date
      isCurrent: true,
    });

    // Add previous names in reverse chronological order (newest first)
    if (user.previousNames && user.previousNames.length > 0) {
      const sortedPreviousNames = [...user.previousNames].sort(
        (a, b) => (b.changedAt || 0) - (a.changedAt || 0)
      );
      sortedPreviousNames.forEach((prevName) => {
        nameHistory.push({
          name: prevName.name,
          changedAt: prevName.changedAt,
          isCurrent: false,
        });
      });
    }

    res.send(nameHistory);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load name history. Please refresh and try again.");
  }
});

router.get("/settings/data", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    const maxOwnedCustomEmotes =
      constants.maxOwnedCustomEmotes + constants.maxOwnedCustomEmotesExtra;
    const maxOwnedCustomStickers = constants.maxOwnedCustomStickers;

    var userId = await routeUtils.verifyLoggedIn(req, true);
    var user =
      userId &&
      (await models.User.findOne({ id: userId, deleted: false })
        .select("name birthday pronouns settings customEmotes customStickers -_id")
        .populate([
          {
            path: "customEmotes",
            select: "id extension name -_id",
            options: { limit: maxOwnedCustomEmotes },
          },
          {
            path: "customStickers",
            select: "id extension name -_id",
            options: { limit: maxOwnedCustomStickers },
          },
        ]));

    if (user) {
      user = user.toJSON();

      if (!user.settings) user.settings = {};

      user.settings.username = user.name;
      user.settings.pronouns = user.pronouns;
      user.settings.birthday = dateOnly.normalizeBirthday(user.birthday);
      utils.remapCustomEmotes(user, userId);
      utils.remapCustomStickers(user, userId);

      // Fetch vanity URL
      const vanityUrl = await models.VanityUrl.findOne({
        userId: userId,
      }).select("url -_id");

      if (vanityUrl) {
        user.settings.vanityUrl = vanityUrl.url;
      }

      res.send(user.settings);
    } else res.send({});
  } catch (e) {
    logger.error(e);
    res.send("Unable to load settings");
  }
});

router.get("/accounts", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req, true);
    var user =
      userId &&
      (await models.User.findOne({ id: userId, deleted: false }).select(
        "accounts -_id"
      ));

    if (user) res.send(user.accounts);
    else res.send({});
  } catch (e) {
    logger.error(e);
    res.send("Unable to load settings");
  }
});

router.post("/youtube", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    let userId = await routeUtils.verifyLoggedIn(req);
    let prop = String(req.body.prop);
    let value = String(req.body.link);

    if (value.length > 200) {
      throw new Error("URL is too long");
    }

    let matches = value.match(youtubeRegex);
    let soundcloudMatches = value.match(soundcloudRegex);
    let spotifyMatches = value.match(spotifyRegex);
    let vimeoMatches = value.match(vimeoRegex);
    let invidiousMatches = value.match(invidiousRegex);
    let directMediaMatches = value.match(
      /^https?:\/\/.*?\.(ogg|mp3|mp4|webm)$/
    );
    let emptyMatches = value.match(/^$/g);

    if (matches) {
      let embedId = 0;
      if (matches && matches.length >= 7) {
        embedId = matches[7];
      }
      let embedIndex = value.indexOf(embedId);

      // Youtube video IDs are 11 characters, so get the substring,
      // & end at the end of the found embedID.
      value = value.substring(0, embedIndex + 11);

      await models.User.updateOne(
        { id: userId },
        { $set: { [`settings.youtube`]: value } }
      );
    } else if (
      soundcloudMatches ||
      spotifyMatches ||
      vimeoMatches ||
      invidiousMatches ||
      directMediaMatches ||
      emptyMatches
    ) {
      await models.User.updateOne(
        { id: userId },
        { $set: { [`settings.youtube`]: value } }
      );
    } else {
      throw new Error("Invalid URL");
    }

    await redis.cacheUserInfo(userId, true);
    res.send("Media updated successfully.");
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not update media. Please try again.");
  }
});

router.post("/deathMessage", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    let userId = await routeUtils.verifyLoggedIn(req);
    var user = await models.User.findOne({ id: userId, deleted: false }).select(
      "name"
    );

    var itemsOwned = await redis.getUserItemsOwned(userId);
    let deathMessage = String(req.body.deathMessage);

    if (!itemsOwned.deathMessageEnabled) {
      errors.forbidden(res, "You must purchase custom death messages from the Shop.");
      return;
    }

    if (itemsOwned.deathMessageChange < 1) {
      errors.forbidden(
        res,
        "You must purchase additional death messages changes from the Shop."
      );
      return;
    }

    // truncate to 150 chars
    if (deathMessage.length > 150) {
      deathMessage = deathMessage.substring(0, 150);
    }

    if (!deathMessage.includes("${name}")) {
      errors.unprocessable(
        res,
        "You must use ${name} in the death message as a placeholder for your username."
      );
      return;
    }

    await models.User.updateOne(
      { id: userId },
      {
        $set: { [`settings.deathMessage`]: deathMessage },
        $inc: { "itemsOwned.deathMessageChange": -1 },
      }
    ).exec();
    await redis.cacheUserInfo(userId, true);
    res.send("Death message updated successfully");
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not update death message. Please try again.");
  }
});

function removeUserDeathSoundFiles(userId) {
  const uploadPath = process.env.UPLOAD_PATH;
  if (!uploadPath) return;
  for (const ext of constants.deathSoundAllowedExts) {
    const p = `${uploadPath}/${userId}_deathSound.${ext}`;
    try {
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch (e) {
      /* ignore */
    }
  }
}

function deathSoundExtFromMime(mime, originalName) {
  const m = (mime || "").toLowerCase();
  if (m.includes("mpeg") || m === "audio/mp3") return "mp3";
  if (m.includes("ogg") || m.includes("opus")) return "ogg";
  if (m.includes("wav") || m.includes("wave")) return "wav";
  if (m.includes("webm")) return "webm";
  const name = String(originalName || "").toLowerCase();
  const match = name.match(/\.([a-z0-9]+)$/);
  if (match && constants.deathSoundAllowedExts.includes(match[1])) {
    return match[1];
  }
  return null;
}

/**
 * Best-effort duration (seconds) from raw audio bytes.
 * Supports WAV (fmt+data), Ogg/WebM (crude granule/duration tags), MP3 (frame scan).
 * Returns null when duration cannot be determined.
 */
function estimateAudioDurationSeconds(buffer, ext) {
  if (!buffer || buffer.length < 16) return null;
  try {
    if (ext === "wav") {
      // RIFF....WAVE
      if (buffer.toString("ascii", 0, 4) !== "RIFF") return null;
      let offset = 12;
      let sampleRate = 0;
      let byteRate = 0;
      let dataSize = 0;
      while (offset + 8 <= buffer.length) {
        const chunkId = buffer.toString("ascii", offset, offset + 4);
        const chunkSize = buffer.readUInt32LE(offset + 4);
        if (chunkId === "fmt " && chunkSize >= 16) {
          sampleRate = buffer.readUInt32LE(offset + 12);
          byteRate = buffer.readUInt32LE(offset + 16);
        } else if (chunkId === "data") {
          dataSize = chunkSize;
        }
        offset += 8 + chunkSize + (chunkSize % 2);
      }
      if (byteRate > 0 && dataSize > 0) return dataSize / byteRate;
      if (sampleRate > 0 && dataSize > 0) return dataSize / (sampleRate * 2);
      return null;
    }

    if (ext === "mp3") {
      // Skip ID3v2
      let i = 0;
      if (
        buffer.length > 10 &&
        buffer.toString("ascii", 0, 3) === "ID3"
      ) {
        const size =
          ((buffer[6] & 0x7f) << 21) |
          ((buffer[7] & 0x7f) << 14) |
          ((buffer[8] & 0x7f) << 7) |
          (buffer[9] & 0x7f);
        i = 10 + size;
      }
      // Scan first MPEG frame for bitrate/sample-rate; estimate from file size
      const bitrateTable = {
        // MPEG1 Layer3
        1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0],
        // MPEG2/2.5 Layer3
        2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
      };
      const sampleRateTable = {
        1: [44100, 48000, 32000],
        2: [22050, 24000, 16000],
        25: [11025, 12000, 8000],
      };
      while (i + 4 < buffer.length && i < 8192) {
        if (buffer[i] === 0xff && (buffer[i + 1] & 0xe0) === 0xe0) {
          const verBits = (buffer[i + 1] >> 3) & 0x3;
          const layerBits = (buffer[i + 1] >> 1) & 0x3;
          const bitrateIdx = (buffer[i + 2] >> 4) & 0xf;
          const srIdx = (buffer[i + 2] >> 2) & 0x3;
          if (layerBits !== 1 || bitrateIdx === 0 || bitrateIdx === 15 || srIdx === 3) {
            i++;
            continue;
          }
          let verKey = 1;
          let srKey = 1;
          if (verBits === 3) {
            verKey = 1;
            srKey = 1;
          } else if (verBits === 2) {
            verKey = 2;
            srKey = 2;
          } else if (verBits === 0) {
            verKey = 2;
            srKey = 25;
          } else {
            i++;
            continue;
          }
          const bitrate = bitrateTable[verKey][bitrateIdx] * 1000;
          const sampleRate = sampleRateTable[srKey][srIdx];
          if (bitrate > 0 && sampleRate > 0) {
            // Approximate duration from remaining payload
            return ((buffer.length - i) * 8) / bitrate;
          }
        }
        i++;
      }
      return null;
    }

    if (ext === "ogg") {
      // Look for first OggS page with sample rate from Opus/Vorbis ident
      // Fallback: crude estimate not available without demux; return null
      return null;
    }

    if (ext === "webm") {
      return null;
    }
  } catch (e) {
    return null;
  }
  return null;
}

router.post("/deathSound", async function (req, res) {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    const itemsOwned = await redis.getUserItemsOwned(userId);

    if (!itemsOwned.deathSoundEnabled) {
      errors.forbidden(
        res,
        "You must purchase Custom Death Sound from the Shop."
      );
      return;
    }

    const form = new formidable();
    form.maxFileSize = constants.maxDeathSoundBytes;
    form.maxFields = 5;

    const [fields, files] = await form.parseAsync(req);
    const file =
      files.file && (Array.isArray(files.file) ? files.file[0] : files.file);
    const filePath = file?.filepath || file?.path;
    if (!filePath) {
      errors.badRequest(res, "No audio file uploaded.");
      return;
    }

    const mime = (file.type || file.mimetype || "").toLowerCase();
    const originalName = file.name || file.originalFilename || "";
    const ext = deathSoundExtFromMime(mime, originalName);
    if (!ext || !constants.deathSoundAllowedExts.includes(ext)) {
      errors.badRequest(
        res,
        "Death sound must be an mp3, ogg, or wav file (webm from the in-browser trimmer is also accepted)."
      );
      return;
    }

    const buffer = fs.readFileSync(filePath);
    if (!buffer.length) {
      errors.badRequest(res, "Uploaded file is empty.");
      return;
    }
    if (buffer.length > constants.maxDeathSoundBytes) {
      errors.payloadTooLarge(
        res,
        "Death sound must be less than 10 MB."
      );
      return;
    }

    // Client sends durationSeconds after trim; also estimate when possible
    const clientDuration = parseFloat(
      String(
        (fields.durationSeconds &&
          (Array.isArray(fields.durationSeconds)
            ? fields.durationSeconds[0]
            : fields.durationSeconds)) ||
          ""
      )
    );
    const estimated = estimateAudioDurationSeconds(buffer, ext);
    const duration =
      Number.isFinite(clientDuration) && clientDuration > 0
        ? clientDuration
        : estimated;

    if (
      duration != null &&
      duration > constants.maxDeathSoundSeconds + 0.15
    ) {
      errors.badRequest(
        res,
        `Death sound must be at most ${constants.maxDeathSoundSeconds} seconds long.`
      );
      return;
    }

    // If we cannot measure duration and file is large, reject as a soft guard
    // (client should always send a trimmed short clip after the editor dialog)
    if (duration == null && buffer.length > 2 * 1024 * 1024) {
      errors.badRequest(
        res,
        "Could not verify audio duration. Trim to 5 seconds in the editor, then upload again."
      );
      return;
    }

    const uploadPath = process.env.UPLOAD_PATH;
    if (!uploadPath) {
      errors.serverError(res, "Upload path is not configured.");
      return;
    }
    if (!fs.existsSync(uploadPath)) fs.mkdirSync(uploadPath);

    const tempPath = `${uploadPath}/${userId}_deathSound.${ext}.tmp`;
    const finalPath = `${uploadPath}/${userId}_deathSound.${ext}`;
    try {
      fs.writeFileSync(tempPath, buffer);
      removeUserDeathSoundFiles(userId);
      fs.renameSync(tempPath, finalPath);

      await models.User.updateOne(
        { id: userId },
        {
          $set: {
            deathSound: true,
            deathSoundExt: ext,
          },
        }
      ).exec();
      await redis.cacheUserInfo(userId, true);

      res.send({
        success: true,
        deathSound: true,
        deathSoundExt: ext,
        url: `/uploads/${userId}_deathSound.${ext}`,
      });
    } finally {
      try {
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      } catch (cleanupErr) {
        /* ignore */
      }
    }
  } catch (e) {
    if (e.message && e.message.indexOf("maxFileSize exceeded") === 0) {
      errors.payloadTooLarge(res, "Death sound must be less than 10 MB.");
      return;
    }
    logger.error(e);
    errors.serverError(res, "Could not upload death sound. Please try again.");
  }
});

router.delete("/deathSound", async function (req, res) {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    const itemsOwned = await redis.getUserItemsOwned(userId);

    if (!itemsOwned.deathSoundEnabled) {
      errors.forbidden(
        res,
        "You must purchase Custom Death Sound from the Shop."
      );
      return;
    }

    removeUserDeathSoundFiles(userId);
    await models.User.updateOne(
      { id: userId },
      {
        $set: {
          deathSound: false,
          deathSoundExt: "ogg",
        },
      }
    ).exec();
    await redis.cacheUserInfo(userId, true);
    res.send({ success: true, deathSound: false });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not remove death sound. Please try again.");
  }
});

// Vanity URL routes moved to /api/vanityUrl

router.post("/customEmote/create", async function (req, res) {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);

    var user = await models.User.findOne({ id: userId, deleted: false }).select(
      "itemsOwned customEmotes _id"
    );
    user = user.toJSON();

    const ownedCustomEmotes =
      user.itemsOwned.customEmotes + user.itemsOwned.customEmotesExtra;
    if (user.customEmotes.length >= ownedCustomEmotes) {
      errors.forbidden(res, "You need to purchase more custom emotes from the shop.");
      return;
    }

    const maxOwnedCustomEmotes =
      constants.maxOwnedCustomEmotes + constants.maxOwnedCustomEmotesExtra;
    if (user.customEmotes.length >= maxOwnedCustomEmotes) {
      errors.forbidden(
        res,
        `You can only have up to ${maxOwnedCustomEmotes} custom emotes linked to your account.`
      );
      return;
    }

    var form = new formidable();
    form.maxFileSize = 2 * 1024 * 1024;
    form.maxFields = 1;

    var [fields, files] = await form.parseAsync(req);

    let customEmote = Object();
    customEmote.name = String(fields.emoteText || "");

    /* customEmote name checks
    - must be non-empty
    - must fit within the constraints for emotify
    - must not be too long
    - must be unique per player
    */
    if (!customEmote.name || !customEmote.name.length) {
      res.status(400);
      res.send("You must give your custom emote a name.");
      return;
    }

    if (customEmote.name.match(/( |:)/)) {
      res.status(400);
      res.send("Custom emote names may not have spaces or colons in them.");
      return;
    }

    if (customEmote.name.length > constants.maxCustomEmoteNameLength) {
      res.status(400);
      res.send("Emote name is too long.");
      return;
    }

    var existingCustomEmote = await models.CustomEmote.findOne({
      creator: new ObjectID(user._id),
      name: customEmote.name,
      deleted: false,
    }).select("-_id");
    if (existingCustomEmote) {
      res.status(400);
      res.send(`You already have a custom emote with that name.`);
      return;
    }

    var existingCustomSticker = await models.CustomSticker.findOne({
      creator: new ObjectID(user._id),
      name: customEmote.name,
      deleted: false,
    }).select("-_id");
    if (existingCustomSticker) {
      res.status(400);
      res.send(`You already have a custom sticker with that name.`);
      return;
    }

    customEmote.id = shortid.generate();
    customEmote.extension = "webp";
    customEmote.creator = req.session.user._id;

    if (!fs.existsSync(`${process.env.UPLOAD_PATH}`))
      fs.mkdirSync(`${process.env.UPLOAD_PATH}`);

    // Convert the data in the file from an octet stream to its original raw bytes
    // https://stackoverflow.com/a/20272545
    const fileContents = fs.readFileSync(files.file.path).toString();
    const matches = fileContents.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);

    if (matches.length !== 3) {
      res.status(400);
      res.send("Invalid octet stream.");
      return;
    }

    const buffer = Buffer.from(matches[2], "base64");

    const image = sharp(buffer, { animated: true });
    image
      .metadata()
      .then(function (metadata) {
        if (metadata.width <= 30 && metadata.height <= 30) {
          // No resizing necessary, construct image.
          return sharp(buffer, { animated: true }).webp();
        } else {
          // Resizing necessary.
          return sharp(buffer, { animated: true }).webp().resize({
            width: 30,
            height: 30,
            fit: "inside",
            withoutEnlargement: true,
          });
        }
      })
      .then(function (webp) {
        // Save to disk
        webp.toFile(
          utils.getCustomEmoteFilepath(
            userId,
            customEmote.id,
            customEmote.extension
          )
        );
      });

    customEmote = new models.CustomEmote(customEmote);
    await customEmote.save();
    await models.User.updateOne(
      { id: userId },
      { $push: { customEmotes: customEmote._id } }
    ).exec();

    // Allow the new custom emote to be cached
    redis.invalidateCachedUser(userId);

    res.send(customEmote);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not create custom emote. Please try again.");
  }
});

router.post("/customEmote/delete", async function (req, res) {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    let customEmoteId = String(req.body.id);

    let customEmote = await models.CustomEmote.findOne({
      id: customEmoteId,
      deleted: false,
    })
      .select("_id id extension name creator")
      .populate([
        {
          path: "creator",
          model: "User",
          select: "id -_id",
        },
      ]);

    if (!customEmote || customEmote.creator.id != userId) {
      errors.forbidden(res, "You can only delete custom emotes you have created.");
      return;
    }

    // not sure if user custom emotes should be removed or not in case it needs to be cited for an offense
    //fs.rmSync(utils.getCustomEmoteFilepath(userId, customEmote.id, customEmote.extension));

    await models.CustomEmote.updateOne(
      { id: customEmoteId },
      { $set: { deleted: true } }
    ).exec();
    await models.User.updateOne(
      { id: customEmote.creator.id },
      { $pull: { customEmotes: customEmote._id } }
    ).exec();

    // Allow the deleted custom emote to be uncached
    redis.invalidateCachedUser(userId);

    res.send(`Deleted custom emote ${customEmote.name}`);
    return;
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not delete custom emote. Please try again.");
  }
});

const STICKER_MIME_TO_EXT = {
  "image/gif": "gif",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
};

router.post("/customSticker/create", async function (req, res) {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);

    var user = await models.User.findOne({ id: userId, deleted: false }).select(
      "itemsOwned customStickers customEmotes _id"
    );
    user = user.toJSON();

    const ownedCustomStickers = user.itemsOwned.customStickers || 0;
    if ((user.customStickers || []).length >= ownedCustomStickers) {
      errors.forbidden(
        res,
        "You need to purchase more sticker slots from the shop."
      );
      return;
    }

    if ((user.customStickers || []).length >= constants.maxOwnedCustomStickers) {
      errors.forbidden(
        res,
        `You can only have up to ${constants.maxOwnedCustomStickers} custom stickers linked to your account.`
      );
      return;
    }

    var form = new formidable();
    form.maxFileSize = constants.maxCustomStickerFileSizeBytes;
    form.maxFields = 1;

    var [fields, files] = await form.parseAsync(req);

    let customSticker = Object();
    customSticker.name = String(fields.stickerText || fields.emoteText || "");

    if (!customSticker.name || !customSticker.name.length) {
      res.status(400);
      res.send("You must give your custom sticker a name.");
      return;
    }

    if (customSticker.name.match(/( |:)/)) {
      res.status(400);
      res.send("Custom sticker names may not have spaces or colons in them.");
      return;
    }

    if (customSticker.name.length > constants.maxCustomStickerNameLength) {
      res.status(400);
      res.send("Sticker name is too long.");
      return;
    }

    var existingCustomSticker = await models.CustomSticker.findOne({
      creator: new ObjectID(user._id),
      name: customSticker.name,
      deleted: false,
    }).select("-_id");
    if (existingCustomSticker) {
      res.status(400);
      res.send(`You already have a custom sticker with that name.`);
      return;
    }

    var existingCustomEmote = await models.CustomEmote.findOne({
      creator: new ObjectID(user._id),
      name: customSticker.name,
      deleted: false,
    }).select("-_id");
    if (existingCustomEmote) {
      res.status(400);
      res.send(`You already have a custom emote with that name.`);
      return;
    }

    customSticker.id = shortid.generate();
    customSticker.creator = req.session.user._id;

    if (!fs.existsSync(`${process.env.UPLOAD_PATH}`))
      fs.mkdirSync(`${process.env.UPLOAD_PATH}`);

    const fileContents = fs.readFileSync(files.file.path).toString();
    const matches = fileContents.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);

    if (!matches || matches.length !== 3) {
      res.status(400);
      res.send("Invalid octet stream.");
      return;
    }

    const mimeType = matches[1].toLowerCase();
    const extension = STICKER_MIME_TO_EXT[mimeType];
    if (!extension) {
      res.status(400);
      res.send("Stickers must be GIF, PNG, JPEG, or WebP.");
      return;
    }

    const buffer = Buffer.from(matches[2], "base64");
    if (buffer.length > constants.maxCustomStickerFileSizeBytes) {
      res.status(400);
      res.send(
        `Sticker file is too large (max ${Math.floor(
          constants.maxCustomStickerFileSizeBytes / (1024 * 1024)
        )} MB).`
      );
      return;
    }

    // Dimension check only — no conversion for now (preserve original bytes / animation).
    // For animated GIFs, sharp's animated metadata reports height as the stacked
    // total of all frames; use pageHeight for the real per-frame size.
    try {
      const metadata = await sharp(buffer, { animated: true }).metadata();
      const maxDim = constants.maxCustomStickerDimension;
      const width = metadata.width || 0;
      const height = metadata.pageHeight || metadata.height || 0;
      if (width > maxDim || height > maxDim) {
        res.status(400);
        res.send(
          `Sticker dimensions must be at most ${maxDim}×${maxDim} pixels (got ${width}×${height}).`
        );
        return;
      }
    } catch (metaErr) {
      res.status(400);
      res.send("Could not read sticker image. Please try another file.");
      return;
    }

    customSticker.extension = extension;
    const filepath = utils.getCustomStickerFilepath(
      userId,
      customSticker.id,
      customSticker.extension
    );
    fs.writeFileSync(filepath, buffer);

    customSticker = new models.CustomSticker(customSticker);
    await customSticker.save();
    await models.User.updateOne(
      { id: userId },
      { $push: { customStickers: customSticker._id } }
    ).exec();

    redis.invalidateCachedUser(userId);

    res.send(customSticker);
  } catch (e) {
    logger.error(e);
    errors.serverError(
      res,
      "Could not create custom sticker. Please try again."
    );
  }
});

router.post("/customSticker/delete", async function (req, res) {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    let customStickerId = String(req.body.id);

    let customSticker = await models.CustomSticker.findOne({
      id: customStickerId,
      deleted: false,
    })
      .select("_id id extension name creator")
      .populate([
        {
          path: "creator",
          model: "User",
          select: "id -_id",
        },
      ]);

    if (!customSticker || customSticker.creator.id != userId) {
      errors.forbidden(
        res,
        "You can only delete custom stickers you have created."
      );
      return;
    }

    await models.CustomSticker.updateOne(
      { id: customStickerId },
      { $set: { deleted: true } }
    ).exec();
    await models.User.updateOne(
      { id: customSticker.creator.id },
      { $pull: { customStickers: customSticker._id } }
    ).exec();

    redis.invalidateCachedUser(userId);

    res.send(`Deleted custom sticker ${customSticker.name}`);
    return;
  } catch (e) {
    logger.error(e);
    errors.serverError(
      res,
      "Could not delete custom sticker. Please try again."
    );
  }
});

router.post("/settings/update", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var prop = String(req.body.prop);
    var value = String(req.body.value);

    if (!routeUtils.validProp(prop)) {
      logger.warn(`Invalid settings prop by ${userId}: ${prop}`);
      errors.badRequest(res, "Invalid settings property.");
      return;
    }

    // Boolean settings: store real booleans (String(true)==="true" was confusing loaders/UI)
    const BOOLEAN_SETTINGS = new Set([
      "onlyFriendDMs",
      "disablePokes",
      "disablePg13Censor",
      "disableAllCensors",
      "hideDeleted",
      "disableProTips",
      "disableSnowstorm",
      "expHighDpiCorrection",
      "autoplay",
      "collapseMedia",
      "disableMediaAutoplay",
      "disableAnimatedAvatars",
      "hideStatistics",
      "hideKarma",
      "hidePointsNegative",
      "hideJoinDate",
      "hideDonorBadge",
      "hideRankedModal",
      "hideTutorialButton",
      "hideCompetitiveModal",
      "hideExternalLinkWarning",
      "ignoreTextColor",
      "accessibleNameColors",
      "ignoreNameFonts",
      "ignoreDeathSounds",
    ]);
    if (BOOLEAN_SETTINGS.has(prop)) {
      value = value === true || value === "true";
    }

    if (prop === "siteColorScheme" && isRetroThemeForcedByCalendar()) {
      res.status(403);
      res.send("Site color scheme is locked on this date.");
      return;
    }

    if (prop === "fontFamily" && !["default", "system", "readable"].includes(value)) {
      errors.badRequest(res, "Invalid font family setting.");
      return;
    }

    if (
      prop === "nameFont" &&
      !constants.nameFontOptions.includes(value)
    ) {
      errors.badRequest(res, "Invalid name font setting.");
      return;
    }

    if (
      prop === "animatedNameColor" &&
      !constants.animatedNameColorOptions.includes(value)
    ) {
      errors.badRequest(res, "Invalid animated name color setting.");
      return;
    }

    if (prop === "hideDonorBadge") {
      if (!(await redis.userInDonorGroup(userId))) {
        errors.forbidden(res, "Only donors can change this setting.");
        return;
      }
      value = value === "true" || value === true ? "true" : "false";
    }

    var itemsOwned = await redis.getUserItemsOwned(userId);

    if (
      (prop == "backgroundColor" ||
        prop == "bannerFormat" ||
        prop == "profilePanelOpacity") &&
      !itemsOwned.customProfile
    ) {
      errors.forbidden(
        res,
        "You must purchase profile customization with coins from the Shop."
      );
      return;
    }

    if (
      prop === "profilePanelOpacity" &&
      !["100", "90", "75", "50", "25", "0"].includes(value)
    ) {
      errors.badRequest(res, "Choose a listed profile panel opacity.");
      return;
    }

    if (prop == "avatarShape" && !itemsOwned.avatarShape) {
      errors.forbidden(res, "You must purchase Square with coins from the Shop.");
      return;
    }

    if (prop == "gameAvatarShape") {
      if (value !== "circle" && value !== "square") {
        errors.badRequest(res, "Invalid in-game avatar shape.");
        return;
      }
      if (!itemsOwned.avatarShape) {
        errors.forbidden(
          res,
          "You must purchase Square with coins from the Shop."
        );
        return;
      }
    }

    if (prop == "customPrimaryColor" && !itemsOwned.customPrimaryColor) {
      errors.forbidden(
        res,
        "You must purchase Custom Site Primary Color with coins from the Shop."
      );
      return;
    }

    if (prop == "iconFilter" && !itemsOwned.iconFilter) {
      errors.forbidden(res, "You must purchase Icon Filter with coins from the Shop.");
      return;
    }

    if (prop == "backgroundRepeatMode" && !itemsOwned.profileBackground) {
      errors.forbidden(
        res,
        "You must purchase Profile Background with coins from the Shop."
      );
      return;
    }

    if (
      (prop == "textColor" || prop == "nameColor") &&
      !itemsOwned.textColors
    ) {
      errors.forbidden(res, "You must purchase text colors with coins from the Shop.");
      return;
    }

    if (prop === "nameFont" && !itemsOwned.nameFont) {
      errors.forbidden(
        res,
        "You must purchase Custom Name Font with coins from the Shop."
      );
      return;
    }

    if (prop === "animatedNameColor") {
      if (!itemsOwned.animatedNameColor) {
        errors.forbidden(
          res,
          "You must purchase Animated Name Colors with coins from the Shop."
        );
        return;
      }
      if (value !== "none" && !itemsOwned.textColors) {
        errors.forbidden(
          res,
          "You must purchase Name and Text Colors before using animated name colors."
        );
        return;
      }
      if (value === "tricolor" && !itemsOwned.tricolorAnimatedGradient) {
        errors.forbidden(
          res,
          "You must purchase Tricolor Animated Gradient from the Shop."
        );
        return;
      }
    }

    if (
      prop === "nameGradientColorA" ||
      prop === "nameGradientColorB"
    ) {
      if (!itemsOwned.animatedNameColor || !itemsOwned.textColors) {
        errors.forbidden(
          res,
          "You must purchase Name and Text Colors and Animated Name Colors first."
        );
        return;
      }
      // Basic hex color validation (#RGB or #RRGGBB)
      if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value)) {
        errors.badRequest(res, "Invalid gradient color.");
        return;
      }
    }

    if (prop === "nameGradientColorC") {
      if (
        !itemsOwned.tricolorAnimatedGradient ||
        !itemsOwned.animatedNameColor ||
        !itemsOwned.textColors
      ) {
        errors.forbidden(
          res,
          "You must purchase Tricolor Animated Gradient first."
        );
        return;
      }
      if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value)) {
        errors.badRequest(res, "Invalid gradient color.");
        return;
      }
    }

    if (prop === "deathMessage") {
      // Truncate to 150 chars first
      if (value.length > 150) {
        value = value.substring(0, 150);
      }

      // Validate deathMessage includes ${name} placeholder (after truncation)
      if (!value.includes("${name}")) {
        errors.unprocessable(
          res,
          "You must use ${name} in the death message as a placeholder for your username."
        );
        return;
      }
    }

    if (prop === "youtube") {
      // Validate URL length
      if (value.length > 200) {
        errors.unprocessable(res, "URL is too long");
        return;
      }

      // Validate URL against allowed patterns
      let matches = value.match(youtubeRegex);
      let soundcloudMatches = value.match(soundcloudRegex);
      let spotifyMatches = value.match(spotifyRegex);
      let vimeoMatches = value.match(vimeoRegex);
      let invidiousMatches = value.match(invidiousRegex);
      let directMediaMatches = value.match(
        /^https?:\/\/.*?\.(ogg|mp3|mp4|webm)$/
      );
      let emptyMatches = value.match(/^$/g);

      if (matches) {
        // For YouTube URLs, extract and truncate to just the video ID portion
        let embedId = 0;
        if (matches && matches.length >= 7) {
          embedId = matches[7];
        }
        let embedIndex = value.indexOf(embedId);
        // Youtube video IDs are 11 characters, so get the substring,
        // & end at the end of the found embedID.
        value = value.substring(0, embedIndex + 11);
      } else if (
        soundcloudMatches ||
        spotifyMatches ||
        vimeoMatches ||
        invidiousMatches ||
        directMediaMatches ||
        emptyMatches
      ) {
        // Valid URL for other allowed services or empty
        // value is already set, no need to modify
      } else {
        errors.badRequest(res, "Invalid URL for media setting.");
        return;
      }
    }

    // Liar's Dice face color: #rrggbb only; empty resets to the default white.
    if (prop === "diceColor") {
      if (!value || value === "none" || value === "null" || value === "undefined") {
        await models.User.updateOne(
          { id: userId },
          { $unset: { "settings.diceColor": "" } }
        );
        await redis.cacheUserInfo(userId, true);
        res.sendStatus(200);
        return;
      }
      if (!/^#[0-9a-fA-F]{6}$/.test(value)) {
        errors.badRequest(res, "Dice color must be a #rrggbb color.");
        return;
      }
      // White is the free default; any other color needs the shop item.
      if (value.toLowerCase() !== "#ffffff" && !itemsOwned.diceColor) {
        errors.forbidden(
          res,
          "You must purchase Liar's Dice Colors with coins from the Shop."
        );
        return;
      }
    }

    // Clearing name/text color restores system defaults (works in light + dark mode)
    if (
      (prop === "textColor" || prop === "nameColor") &&
      (!value || value === "none" || value === "null" || value === "undefined")
    ) {
      const warnKey =
        prop === "textColor" ? "settings.warnTextColor" : "settings.warnNameColor";
      await models.User.updateOne(
        { id: userId },
        {
          $unset: {
            [`settings.${prop}`]: "",
            [warnKey]: "",
          },
        }
      );
      await redis.cacheUserInfo(userId, true);
      res.sendStatus(200);
      return;
    }

    let unsetOperator = {};
    if (prop === "textColor") {
      unsetOperator = { $unset: { "settings.warnTextColor": "" } };
    }
    if (prop === "nameColor") {
      unsetOperator = { $unset: { "settings.warnNameColor": "" } };
    }
    await models.User.updateOne(
      { id: userId },
      { $set: { [`settings.${prop}`]: value }, ...unsetOperator }
    );
    await redis.cacheUserInfo(userId, true);

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not update settings. Please try again.");
  }
});

router.post("/bio", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var bio = String(req.body.bio);
    var perm = "editBio";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    if (bio.length < constants.maxBioContentLength) {
      await models.User.updateOne({ id: userId }, { $set: { bio: bio } });
      res.sendStatus(200);
    } else if (bio.length >= constants.maxBioContentLength) {
      errors.unprocessable(
        res,
        `Bio must be less than ${constants.maxBioContentLength} characters`
      );
    } else {
      errors.serverError(res, "Could not edit bio. Please try again.");
    }
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not edit bio. Please try again.");
  }
});

function githubLinkView(github) {
  if (!github || !github.username) return { username: "", status: null };
  return {
    username: github.username,
    status: github.status,
    additions: github.additions,
    deletions: github.deletions,
    commits: github.commits,
    lastSynced: github.lastSynced,
  };
}

router.get("/github", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    const user = await models.User.findOne({ id: userId }).select("github").lean();
    res.send(githubLinkView(user && user.github));
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load your GitHub link. Please try again.");
  }
});

router.post("/github", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    const username = String(req.body.username || "").trim().replace(/^@/, "");

    if (!(await redis.rateLimit(userId, "githubLink"))) {
      errors.tooManyRequests(res, "You're doing that too much. Please wait a few seconds.");
      return;
    }

    if (!username) {
      await models.User.updateOne({ id: userId }, { $unset: { github: "" } });
      res.send(githubLinkView(null));
      return;
    }

    if (!githubContributions.isValidUsername(username)) {
      errors.unprocessable(res, "That isn't a valid GitHub username.");
      return;
    }

    const user = await models.User.findOne({ id: userId }).select("github").lean();
    const current = user && user.github;
    if (current && current.username && current.username.toLowerCase() == username.toLowerCase()) {
      res.send(githubLinkView(current));
      return;
    }

    const login = await githubContributions.findGithubLogin(username);
    if (!login) {
      errors.unprocessable(res, "No GitHub user exists with that username.");
      return;
    }

    const github = { username: login, status: "pending", requestedAt: Date.now() };
    await models.User.updateOne({ id: userId }, { $set: { github } });
    res.send(githubLinkView(github));
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not save your GitHub username. Please try again.");
  }
});

router.post("/contributorBio", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var bio = String(req.body.bio || "");

    // Limit to 240 characters
    if (bio.length > 240) {
      errors.unprocessable(res, "Contributor bio must be 240 characters or less.");
      return;
    }

    await models.User.updateOne(
      { id: userId },
      { $set: { contributorBio: bio } }
    );
    await redis.cacheUserInfo(userId, true);

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not update contributor bio. Please try again.");
  }
});

router.post("/donorBio", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var bio = String(req.body.bio || "");

    if (bio.length > 240) {
      errors.unprocessable(res, "Donor bio must be 240 characters or less.");
      return;
    }

    var donorGroup = await models.Group.findOne({ name: "Donor" }).select(
      "_id"
    );
    if (!donorGroup) {
      errors.notFound(res, "Donor group not configured.");
      return;
    }

    var userDoc = await models.User.findOne({
      id: userId,
      deleted: false,
    }).select("_id");

    if (!userDoc) {
      errors.notFound(res, "User not found.");
      return;
    }

    var inDonorGroup = await models.InGroup.findOne({
      user: userDoc._id,
      group: donorGroup._id,
    });

    if (!inDonorGroup) {
      res.status(403);
      res.send("Only donors can edit the donor blurb.");
      return;
    }

    await models.User.updateOne({ id: userId }, { $set: { donorBio: bio } });
    await redis.cacheUserInfo(userId, true);

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not update donor blurb. Please try again.");
  }
});

router.post("/pronouns", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var pronouns = String(req.body.pronouns);
    var perm = "editPronouns";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    if (pronouns.length < constants.maxPronounsContentLength) {
      await models.User.updateOne(
        { id: userId },
        { $set: { pronouns: pronouns } }
      );
      res.sendStatus(200);
    } else if (pronouns.length >= constants.maxPronounsContentLength) {
      errors.unprocessable(
        res,
        `Pronouns must be less than ${constants.maxPronounsContentLength} characters`
      );
    } else {
      errors.serverError(res, "Could not edit pronouns. Please try again.");
    }
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not edit pronouns. Please try again.");
  }
});

function removeUserBannerFiles(userId) {
  const uploadPath = process.env.UPLOAD_PATH;
  for (const ext of ["webp", "gif", "png", "jpg", "jpeg"]) {
    const p = `${uploadPath}/${userId}_banner.${ext}`;
    try {
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch (e) {
      /* ignore */
    }
  }
}

router.post("/banner", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var itemsOwned = await redis.getUserItemsOwned(userId);
    const currentUser = await models.User.findOne({ id: userId })
      .select("bannerLocked")
      .lean();

    if (currentUser?.bannerLocked) {
      errors.forbidden(
        res,
        "Your profile banner is locked by a moderator. Please contact a moderator to change it."
      );
      return;
    }

    // Need Profile Customization and/or Animated Profile Banner
    if (!itemsOwned.customProfile && !itemsOwned.animatedBanner) {
      errors.forbidden(
        res,
        "You must purchase Profile Customization or Animated Profile Banner from the Shop."
      );
      return;
    }

    var form = new formidable();
    // Allow large GIF/WebP uploads (up to 20 MB); animation only kept with add-on
    form.maxFileSize = 20 * 1024 * 1024;
    form.maxFields = 1;

    var [fields, files] = await form.parseAsync(req);
    const file =
      files.image && (Array.isArray(files.image) ? files.image[0] : files.image);
    // Optional chaining: missing upload must 400, not throw 500 on file.path
    const filePath = file?.filepath || file?.path;
    if (!filePath) {
      errors.badRequest(res, "No image uploaded.");
      return;
    }

    const uploadPath = process.env.UPLOAD_PATH;
    if (!fs.existsSync(uploadPath)) fs.mkdirSync(uploadPath);

    const buffer = fs.readFileSync(filePath);
    const mime = (file.type || file.mimetype || "").toLowerCase();
    let metadata;
    try {
      metadata = await sharp(buffer, { animated: true }).metadata();
    } catch (metaErr) {
      errors.badRequest(res, "Could not read banner image.");
      return;
    }

    const pages = metadata.pages || 1;
    const isAnimatedSource =
      pages > 1 || mime === "image/gif" || metadata.format === "gif";

    // Soft per-frame dimension check for animated sources
    const frameW = metadata.width || 0;
    const frameH = metadata.pageHeight || metadata.height || 0;
    if (isAnimatedSource && (frameW > 1800 || frameH > 600)) {
      errors.badRequest(
        res,
        "Banner frame dimensions must be at most 1800×600."
      );
      return;
    }

    let bannerExt = "webp";
    // Only keep animation if the user owns the add-on
    const keepAnimation = isAnimatedSource && !!itemsOwned.animatedBanner;

    // Process into a temp file first so validation failures never delete the
    // existing banner (e.g. animated PNG rejected after GIF/WebP check).
    let tempPath = null;
    try {
      if (keepAnimation) {
        // Preserve original GIF/WebP animation (up to 20 MB)
        if (mime === "image/gif" || metadata.format === "gif") {
          bannerExt = "gif";
        } else if (mime === "image/webp" || metadata.format === "webp") {
          bannerExt = "webp";
        } else {
          errors.badRequest(res, "Animated banners must be GIF or WebP.");
          return;
        }
        tempPath = `${uploadPath}/${userId}_banner.${bannerExt}.tmp`;
        fs.writeFileSync(tempPath, buffer);
      } else {
        // Static banner path: first frame only if source was animated GIF/WebP
        if (!itemsOwned.customProfile && !itemsOwned.animatedBanner) {
          errors.forbidden(
            res,
            "You must purchase Profile Customization for banners."
          );
          return;
        }
        // Users with only animatedBanner can still upload; without keepAnimation
        // we freeze to a static webp so it never animates until they re-upload with add-on
        // (or have customProfile for static uploads).
        if (
          !itemsOwned.customProfile &&
          isAnimatedSource &&
          !itemsOwned.animatedBanner
        ) {
          errors.forbidden(
            res,
            "You must purchase Profile Customization or Animated Profile Banner from the Shop."
          );
          return;
        }

        bannerExt = "webp";
        tempPath = `${uploadPath}/${userId}_banner.webp.tmp`;
        // pages: 1 / animated: false → first frame only for gifs
        await sharp(buffer, { animated: false, pages: 1 })
          .webp({ quality: 100 })
          .resize({
            width: 900,
            height: 300,
            withoutEnlargement: true,
            kernel: sharp.kernel.lanczos3,
          })
          .toFile(tempPath);
      }

      // New banner is ready — replace existing files, then promote temp → final
      const finalPath = `${uploadPath}/${userId}_banner.${bannerExt}`;
      const bannerUpdate = await models.User.updateOne(
        { id: userId, bannerLocked: { $ne: true } },
        { $set: { banner: true, bannerExt } }
      ).exec();
      if (!(bannerUpdate.matchedCount ?? bannerUpdate.n)) {
        errors.forbidden(
          res,
          "Your profile banner is locked by a moderator. Please contact a moderator to change it."
        );
        return;
      }

      removeUserBannerFiles(userId);
      fs.renameSync(tempPath, finalPath);
      tempPath = null;

      await redis.cacheUserInfo(userId, true);

      res.sendStatus(200);
    } finally {
      if (tempPath) {
        try {
          if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
        } catch (cleanupErr) {
          /* ignore */
        }
      }
    }
  } catch (e) {
    if (e.message && e.message.indexOf("maxFileSize exceeded") == 0)
      errors.payloadTooLarge(
        res,
        "Image is too large, banner must be less than 20 MB."
      );
    else {
      logger.error(e);
      errors.serverError(res, "Could not upload banner image. Please try again.");
    }
  }
});

router.post("/banner/clear", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);

    const bannerUpdate = await models.User.updateOne(
      { id: userId, bannerLocked: { $ne: true } },
      { $set: { banner: false, bannerExt: "webp" } }
    ).exec();
    if (!(bannerUpdate.matchedCount ?? bannerUpdate.n)) {
      errors.forbidden(
        res,
        "Your profile banner is locked by a moderator. Please contact a moderator to change it."
      );
      return;
    }

    removeUserBannerFiles(userId);
    await redis.cacheUserInfo(userId, true);

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not clear banner. Please try again.");
  }
});

router.post("/forumBanner", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var itemsOwned = await redis.getUserItemsOwned(userId);

    if (!itemsOwned.forumBanner) {
      errors.forbidden(
        res,
        "You must purchase Forum Banner with coins from the Shop."
      );
      return;
    }

    var form = new formidable();
    form.maxFileSize = 2 * 1024 * 1024;
    form.maxFields = 1;

    var [fields, files] = await form.parseAsync(req);

    if (!fs.existsSync(`${process.env.UPLOAD_PATH}`))
      fs.mkdirSync(`${process.env.UPLOAD_PATH}`);

    await sharp(files.image.path)
      .webp({ quality: 90 })
      .resize({
        width: 500,
        height: 100,
        fit: "cover",
        position: "center",
        kernel: sharp.kernel.lanczos3,
      })
      .toFile(`${process.env.UPLOAD_PATH}/${userId}_forumBanner.webp`);

    await models.User.updateOne({ id: userId }, { $set: { forumBanner: true } });
    await redis.cacheUserInfo(userId, true);

    res.sendStatus(200);
  } catch (e) {
    if (e.message.indexOf("maxFileSize exceeded") == 0)
      errors.payloadTooLarge(
        res,
        "Image is too large, forum banner must be less than 2 MB."
      );
    else {
      logger.error(e);
      errors.serverError(res, "Could not upload forum banner image. Please try again.");
    }
  }
});

router.delete("/forumBanner", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var itemsOwned = await redis.getUserItemsOwned(userId);

    if (!itemsOwned.forumBanner) {
      errors.forbidden(
        res,
        "You must purchase Forum Banner with coins from the Shop."
      );
      return;
    }

    const filePath = `${process.env.UPLOAD_PATH}/${userId}_forumBanner.webp`;
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    await models.User.updateOne({ id: userId }, { $set: { forumBanner: false } });
    await redis.cacheUserInfo(userId, true);

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not remove forum banner image. Please try again.");
  }
});

function removeUserAvatarFiles(userId) {
  utils.removeAvatarVariantFiles(process.env.UPLOAD_PATH, `${userId}_avatar`);
}

router.post("/avatar", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var itemsOwned = await redis.getUserItemsOwned(userId);
    const currentUser = await models.User.findOne({ id: userId })
      .select("avatarLocked")
      .lean();

    if (currentUser?.avatarLocked) {
      errors.forbidden(
        res,
        "Your profile picture is locked by a moderator. Please contact a moderator to change it."
      );
      return;
    }

    var form = new formidable();
    // 25 MB only with Animated Profile Picture; static avatars stay 1 MB
    form.maxFileSize = itemsOwned.animatedAvatar
      ? 25 * 1024 * 1024
      : 1 * 1024 * 1024;
    form.maxFields = 1;

    var [fields, files] = await form.parseAsync(req);
    const file =
      files.image && (Array.isArray(files.image) ? files.image[0] : files.image);
    const filePath = file?.filepath || file?.path;
    if (!filePath) {
      errors.badRequest(res, "No image uploaded.");
      return;
    }

    const uploadPath = process.env.UPLOAD_PATH;
    if (!fs.existsSync(uploadPath)) fs.mkdirSync(uploadPath);

    const buffer = fs.readFileSync(filePath);
    const mime = (file.type || file.mimetype || "").toLowerCase();
    let metadata;
    try {
      metadata = await sharp(buffer, { animated: true }).metadata();
    } catch (metaErr) {
      errors.badRequest(res, "Could not read avatar image.");
      return;
    }

    const pages = metadata.pages || 1;
    const isAnimatedSource =
      pages > 1 || mime === "image/gif" || metadata.format === "gif";
    // Only keep animation if the user owns the add-on
    const keepAnimation = isAnimatedSource && !!itemsOwned.animatedAvatar;

    // Soft per-frame dimension check for animated sources (before 100×100 resize)
    const frameW = metadata.width || 0;
    const frameH = metadata.pageHeight || metadata.height || 0;
    if (isAnimatedSource && (frameW > 1024 || frameH > 1024)) {
      errors.badRequest(
        res,
        "Avatar frame dimensions must be at most 1024×1024."
      );
      return;
    }

    // Always store as .webp so existing clients (/uploads/{id}_avatar.webp) work.
    // Animated sources become animated WebP when keepAnimation is true.
    let tempPath = null;
    try {
      tempPath = `${uploadPath}/${userId}_avatar.webp.tmp`;

      if (keepAnimation) {
        if (
          !(
            mime === "image/gif" ||
            mime === "image/webp" ||
            metadata.format === "gif" ||
            metadata.format === "webp"
          )
        ) {
          errors.badRequest(res, "Animated avatars must be GIF or WebP.");
          return;
        }
        await sharp(buffer, { animated: true, limitInputPixels: false })
          .resize(100, 100, {
            kernel: sharp.kernel.lanczos3,
            fit: "cover",
            position: "center",
          })
          .webp({ quality: 90, effort: 4 })
          .toFile(tempPath);
      } else {
        // Static path: first frame only if source was animated
        await sharp(buffer, { animated: false, pages: 1 })
          .webp({ quality: 100 })
          .resize(100, 100, {
            kernel: sharp.kernel.lanczos3,
            fit: "cover",
            position: "center",
          })
          .toFile(tempPath);
      }

      const finalPath = `${uploadPath}/${userId}_avatar.webp`;
      const staticPath = `${uploadPath}/${userId}_avatar_static.webp`;
      const avatarUpdate = await models.User.updateOne(
        { id: userId, avatarLocked: { $ne: true } },
        { $set: { avatar: true } }
      ).exec();
      if (!(avatarUpdate.matchedCount ?? avatarUpdate.n)) {
        errors.forbidden(
          res,
          "Your profile picture is locked by a moderator. Please contact a moderator to change it."
        );
        return;
      }

      removeUserAvatarFiles(userId);
      fs.renameSync(tempPath, finalPath);
      tempPath = null;
      try {
        if (keepAnimation) {
          await utils.writeStaticAvatarFrame(buffer, staticPath);
        } else {
          fs.copyFileSync(finalPath, staticPath);
        }
      } catch (staticErr) {
        logger.warn(staticErr);
      }

      await redis.cacheUserInfo(userId, true);

      res.sendStatus(200);
    } finally {
      if (tempPath) {
        try {
          if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
        } catch (cleanupErr) {
          /* ignore */
        }
      }
    }
  } catch (e) {
    if (e.message && e.message.indexOf("maxFileSize exceeded") == 0)
      errors.payloadTooLarge(
        res,
        itemsOwned && itemsOwned.animatedAvatar
          ? "Image is too large, animated avatar must be less than 25 MB."
          : "Image is too large, avatar must be less than 1 MB."
      );
    else {
      logger.error(e);
      errors.serverError(res, "Could not upload avatar image. Please try again.");
    }
  }
});

router.post("/avatar/delete", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);

    const avatarUpdate = await models.User.updateOne(
      { id: userId, avatarLocked: { $ne: true } },
      { $set: { avatar: false } }
    ).exec();
    if (!(avatarUpdate.matchedCount ?? avatarUpdate.n)) {
      errors.forbidden(
        res,
        "Your profile picture is locked by a moderator. Please contact a moderator to change it."
      );
      return;
    }
    await redis.cacheUserInfo(userId, true);

    // Best-effort delete of uploaded files (default letter avatar when avatar is false)
    try {
      removeUserAvatarFiles(userId);
    } catch (fileErr) {
      logger.warn(fileErr);
    }

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not remove avatar. Please try again.");
  }
});

router.post("/profileBackground", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var itemsOwned = await redis.getUserItemsOwned(userId);

    if (!itemsOwned.profileBackground) {
      errors.forbidden(
        res,
        "You must purchase Profile Background with coins from the Shop."
      );
      return;
    }

    var form = new formidable();
    form.maxFileSize = 5 * 1024 * 1024; // 5MB max for background images
    form.maxFields = 1;

    var [fields, files] = await form.parseAsync(req);

    if (!fs.existsSync(`${process.env.UPLOAD_PATH}`))
      fs.mkdirSync(`${process.env.UPLOAD_PATH}`);

    // Convert and optimize the background image
    // No specific resize - allow user to upload their preferred size
    await sharp(files.image.path)
      .webp({ quality: 85 })
      .toFile(`${process.env.UPLOAD_PATH}/${userId}_profileBackground.webp`);

    await models.User.updateOne(
      { id: userId },
      { $set: { profileBackground: true } }
    );
    await redis.cacheUserInfo(userId, true);

    res.sendStatus(200);
  } catch (e) {
    if (e.message.indexOf("maxFileSize exceeded") == 0)
      errors.payloadTooLarge(res, "Image is too large, background must be less than 5 MB.");
    else {
      logger.error(e);
      errors.serverError(res, "Could not upload profile background image. Please try again.");
    }
  }
});

router.delete("/profileBackground", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var itemsOwned = await redis.getUserItemsOwned(userId);

    if (!itemsOwned.profileBackground) {
      errors.forbidden(
        res,
        "You must purchase Profile Background with coins from the Shop."
      );
      return;
    }

    // Delete the profile background file if it exists
    const filePath = `${process.env.UPLOAD_PATH}/${userId}_profileBackground.webp`;
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    // Update database to mark profileBackground as false
    await models.User.updateOne(
      { id: userId },
      { $set: { profileBackground: false } }
    );
    await redis.cacheUserInfo(userId, true);

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not remove profile background image. Please try again.");
  }
});

router.post("/birthday", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    let userId = await routeUtils.verifyLoggedIn(req);
    var perm = "changeBday";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) {
      return;
    }

    // The database is the source of truth for the one-change limit (the old
    // check read a field off an un-awaited promise, so it never blocked).
    const current = await models.User.findOne({ id: userId })
      .select("bdayChanged -_id")
      .lean();

    if (current?.bdayChanged) {
      errors.conflict(
        res,
        "You have already changed your birthday. Please contact a moderator if you need to reset it."
      );
      return;
    }

    let value = String(req.body.date).trim();
    if (!dateOnly.isDateOnlyString(value)) {
      errors.badRequest(res, "Birthday must be in YYYY-MM-DD format.");
      return;
    }

    // Conditional update so two concurrent requests cannot both succeed.
    const result = await models.User.updateOne(
      { id: userId, bdayChanged: { $ne: true } },
      {
        $set: { birthday: value, bdayChanged: true },
      }
    ).exec();
    await redis.cacheUserInfo(userId, true);

    if (!result.matchedCount && !result.n) {
      errors.conflict(
        res,
        "You have already changed your birthday. Please contact a moderator if you need to reset it."
      );
      return;
    }

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not update birthday. Please try again.");
  }
});

router.delete("/birthday", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    let userId = await routeUtils.verifyLoggedIn(req);

    await models.User.updateOne(
      { id: userId },
      {
        // Clearing hides the date but keeps the one-change limit; only an
        // admin "Reset Birthday Limit" re-enables changing it.
        $unset: { birthday: "" },
      }
    ).exec();
    await redis.cacheUserInfo(userId, true);

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not clear birthday. Please try again.");
  }
});

router.post("/name", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var itemsOwned = await redis.getUserItemsOwned(userId);
    var name = String(req.body.name);
    var perm = "changeName";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    const currentUser = await models.User.findOne({ id: userId }).select(
      "name nameLocked"
    );
    if (currentUser?.nameLocked) {
      errors.forbidden(
        res,
        "Your username is locked by a moderator. Please contact a moderator to change it."
      );
      return;
    }

    if (name.length == 3 && !itemsOwned.threeCharName) {
      errors.forbidden(
        res,
        "You must purchase 3 character usernames with coins from the Shop."
      );
      return;
    }

    if (name.length == 2 && !itemsOwned.twoCharName) {
      errors.forbidden(
        res,
        "You must purchase 2 character usernames with coins from the Shop."
      );
      return;
    }

    if (name.length == 1 && !itemsOwned.oneCharName) {
      errors.forbidden(
        res,
        "You must purchase 1 character usernames with coins from the Shop."
      );
      return;
    }

    if (name.length < 1 || name.length > constants.maxUserNameLength) {
      errors.unprocessable(
        res,
        `Names must be between 4 and ${constants.maxUserNameLength} characters.`
      );
      return;
    }

    if (!name.match(routeUtils.usernameRegex)) {
      errors.badRequest(
        res,
        "Names can only contain letters, numbers, and nonconsecutive undescores/hyphens."
      );
      return;
    }

    var ownedItems = await redis.getUserItemsOwned(userId);

    if (ownedItems.nameChange < 1) {
      errors.forbidden(
        res,
        "You must purchase additional name changes with coins from the Shop."
      );
      return;
    }

    var existingUser = await models.User.findOne({
      name: new RegExp(`^${name}$`, "i"),
    }).select("_id");

    if (existingUser) {
      errors.conflict(res, "There is already a user with this name.");
      return;
    }

    // Get current user to record previous name
    const oldName = currentUser ? currentUser.name : null;

    // Update name and record previous name
    const updateQuery = {
      $set: { name: name, nameChanged: true },
      $addToSet: { accountClaims: "name" },
      $inc: { "itemsOwned.nameChange": -1 },
    };

    // Add previous name to history if it exists and is different
    if (oldName && oldName !== name) {
      updateQuery.$push = {
        previousNames: {
          name: oldName,
          changedAt: Date.now(),
        },
      };
    }

    await models.User.ensureAccountIndexes();
    const nameUpdate = await models.User.updateOne(
      { id: userId, nameLocked: { $ne: true } },
      updateQuery
    ).exec();
    if (!(nameUpdate.matchedCount ?? nameUpdate.n)) {
      errors.forbidden(
        res,
        "Your username is locked by a moderator. Please contact a moderator to change it."
      );
      return;
    }

    await redis.cacheUserInfo(userId, true);

    res.sendStatus(200);
  } catch (e) {
    if (e.code === 11000 && e.keyPattern?.name)
      return errors.conflict(res, "There is already a user with this name.");
    logger.error(e);
    errors.serverError(res, "Could not change username. Please try again.");
  }
});

router.post("/block", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToBlock = String(req.body.user);

    if (userId == userIdToBlock) {
      errors.badRequest(res, "You cannot block yourself.");
      return;
    }

    var userToBlock = await models.User.findOne({ id: userIdToBlock }).select(
      "_id"
    );

    if (!userToBlock) {
      errors.notFound(res, "User not found.");
      return;
    }

    var user = await models.User.findOne({ id: userId }).select("blockedUsers");

    const blocking = user.blockedUsers.indexOf(userIdToBlock) == -1;

    // The block cuts communication now. Keeping each other out of games
    // waits for staff to approve the request filed here. Unblocking drops
    // the request too, approved or not.
    if (blocking) {
      await models.User.updateOne(
        { id: userId },
        { $addToSet: { blockedUsers: userIdToBlock } }
      ).exec();
      await blocks.recordBlockRequest(userId, userIdToBlock);
    } else {
      await models.User.updateOne(
        { id: userId },
        { $pull: { blockedUsers: userIdToBlock } }
      ).exec();
      await blocks.removeBlockRequest(userId, userIdToBlock);
    }

    await redis.cacheUserInfo(userId, true);
    res.send({ blocked: blocking });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not block user. Please try again.");
  }
});

async function unlove(userId, userIdToLove) {
  await models.Love.deleteOne({ userId, loveId: userIdToLove }).exec();
  await models.Love.deleteOne({ userId: userIdToLove, loveId: userId }).exec();

  await models.User.updateMany(
    { id: { $in: [userId, userIdToLove] } },
    { love: "" }
  ).exec();

  await models.LoveRequest.deleteOne({ userId: userIdToLove }).exec();
  await models.LoveRequest.deleteOne({ userId: userId }).exec();

  return;
}

async function acceptLove(userId, userIdToLove, type, userName) {
  if (type === "Lover") {
    var love = new models.Love({
      userId: userId,
      loveId: userIdToLove,
      type: type,
    });
    await love.save();

    love = new models.Love({
      userId: userIdToLove,
      loveId: userId,
      type: type,
    });
    await love.save();

    await routeUtils.createNotification(
      {
        content: `${userName} accepted your love!`,
        icon: "fas fa-heart",
        link: `/user/${userId}`,
      },
      [userIdToLove]
    );
  }

  if (type === "Married") {
    await models.Love.updateOne(
      { userId: userIdToLove },
      { $set: { type: "Married" } }
    ).exec();
    await models.Love.updateOne(
      { userId: userId },
      { $set: { type: "Married" } }
    ).exec();

    await routeUtils.createNotification(
      {
        content: `${userName} accepted your marriage proposal!`,
        icon: "fas fa-ring",
        link: `/user/${userId}`,
      },
      [userIdToLove]
    );
  }

  await models.LoveRequest.deleteOne({ userId: userIdToLove }).exec();
  await models.LoveRequest.deleteOne({ userId: userId }).exec();

  await models.LoveRequest.deleteMany({
    $or: [{ userId: userId }, { loveId: userId }],
  }).exec();
}

router.post("/love", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userName = await redis.getUserName(userId);
    var userIdToLove = String(req.body.user);

    var currentLove = String(req.body.type);
    var requestType = String(req.body.reqType);

    if (userId === userIdToLove) {
      res.status(400);
      res.send({
        message: "Self love is good, but the site doesn't work that way.",
        love: null,
      });
      return;
    }

    // Does the user have an active love request sent to a different user already?
    // SHOULD PROBABLY TELL THE USER ON FRONT END THAT SENDING REQUEST WILL CANCEL THEIR OTHER REQUESTS INSTEAD.
    var otherUserRequest = await models.LoveRequest.findOne({
      userId: userId,
    }).select("targetId type -_id");

    if (otherUserRequest !== null) {
      otherUserRequest = otherUserRequest.toJSON();

      if (otherUserRequest.targetId !== userIdToLove) {
        await models.LoveRequest.deleteOne({
          userId,
          targetId: userIdToLove,
        }).exec();
      }
    }

    var existingRequest = await models.LoveRequest.findOne({
      userId,
      targetId: userIdToLove,
    }).select("type -_id");

    // Cancel existing request
    if (existingRequest) {
      var cancelMessage = "";
      if (existingRequest.toJSON().type === "Married") {
        cancelMessage = "Marriage proposal cancelled.";
      } else {
        cancelMessage = "Love request cancelled.";
      }
      await models.LoveRequest.deleteOne({
        userId,
        targetId: userIdToLove,
      }).exec();
      res.send({ message: cancelMessage, love: null });
      return;
    }

    var existingLove = await models.Love.findOne({
      userId,
      loveId: userIdToLove,
    }).select("type _id");

    if (
      currentLove === "Married" &&
      existingLove.toJSON().type === "Married" &&
      requestType === "Marry"
    ) {
      await unlove(userId, userIdToLove, "Married");
      res.send({ message: "Divorced this user.", love: {} });
      return;
    } else {
      // Unlove
      if (
        existingLove !== null &&
        existingLove.toJSON().type === "Lover" &&
        currentLove === "Lover" &&
        requestType === "Love"
      ) {
        await unlove(userId, userIdToLove, "Lover");
        res.send({ message: "Broke up with this user.", love: {} });
        return;
      }
    }

    existingRequest = await models.LoveRequest.findOne({
      userId: userIdToLove,
      targetId: userId,
    }).select("type _id");

    // Accept existing request
    if (existingRequest) {
      var requestType = existingRequest.toJSON().type;

      await acceptLove(userId, userIdToLove, requestType, userName);
      var love = await models.Love.findOne({ userId: userIdToLove }).select(
        "loveId type"
      );

      if (love) {
        love = love.toJSON();

        var userLove = await models.User.findOne({ id: love.loveId }).select(
          "id name avatar -_id"
        );

        userLove = userLove.toJSON();
        userLove.type = love.type;

        if (requestType === "Lover") {
          res.send({ message: "Love request accepted!", love: userLove });
        } else if (requestType === "Married") {
          res.send({ message: "Marriage proposal accepted!", love: userLove });
        }
        return;
      }
    }

    var createRequestType, notifContent, image, response, err;
    if (currentLove === "Lover") {
      createRequestType = "Married";
      notifContent = `${userName} proposed marriage to you!`;
      image = "fas fa-ring";
      response = "Marriage proposal sent!";
      err = "Error sending marriage proposal";
    } else {
      createRequestType = "Lover";
      notifContent = `${userName} sent a love request!`;
      image = "fas fa-heart";
      response = "Love request sent!";
      err = "Error sending love request";
    }

    // Create new request
    var request = new models.LoveRequest({
      userId: userId,
      targetId: userIdToLove,
      type: createRequestType,
    });
    await request.save();

    await routeUtils.createNotification(
      {
        content: notifContent,
        icon: image,
        link: `/user/${userId}`,
      },
      [userIdToLove]
    );

    res.send({ message: response, requestType: createRequestType });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, err || "Could not send love/marriage request. Please try again.");
  }
});

router.post("/friend", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userName = await redis.getUserName(userId);
    var userIdToFriend = String(req.body.user);

    if (userId == userIdToFriend) {
      errors.badRequest(res, "You cannot be friends with yourself.");
      return;
    }

    var existingRequest = await models.FriendRequest.findOne({
      userId,
      targetId: userIdToFriend,
    }).select("_id");

    // Cancel existing request
    if (existingRequest) {
      await models.FriendRequest.deleteOne({
        userId,
        targetId: userIdToFriend,
      }).exec();
      res.send("Friend request cancelled.");
      return;
    }

    var existingFriend = await models.Friend.findOne({
      userId,
      friendId: userIdToFriend,
    }).select("_id");

    // Unfriend
    if (existingFriend) {
      await models.Friend.deleteOne({
        userId,
        friendId: userIdToFriend,
      }).exec();
      await models.Friend.deleteOne({
        userId: userIdToFriend,
        friendId: userId,
      }).exec();

      await models.User.updateMany(
        { id: { $in: [userId, userIdToFriend] } },
        { $inc: { numFriends: -1 } }
      ).exec();

      res.send("Unfriended this user.");
      return;
    }

    existingRequest = await models.FriendRequest.findOne({
      userId: userIdToFriend,
      targetId: userId,
    }).select("_id");

    // Accept existing request
    if (existingRequest) {
      var userToFriend = await models.User.findOne({
        id: userIdToFriend,
      }).select("lastActive");

      var friend = new models.Friend({
        userId: userId,
        friendId: userIdToFriend,
        lastActive: Date.now(),
      });
      await friend.save();

      friend = new models.Friend({
        userId: userIdToFriend,
        friendId: userId,
        lastActive: userToFriend.lastActive || Date.now(),
      });
      await friend.save();

      await models.FriendRequest.deleteOne({
        userId: userIdToFriend,
        targetId: userId,
      }).exec();

      await models.User.updateMany(
        { id: { $in: [userId, userIdToFriend] } },
        { $inc: { numFriends: 1 } }
      ).exec();

      await routeUtils.createNotification(
        {
          content: `${userName} accepted your friend request.`,
          icon: "fas fa-users",
          link: `/user/${userId}`,
        },
        [userIdToFriend]
      );

      res.send("Friend request accepted.");
      return;
    }

    // Create new request
    var request = new models.FriendRequest({
      userId: userId,
      targetId: userIdToFriend,
    });
    await request.save();

    await routeUtils.createNotification(
      {
        content: `${userName} sent a friend request.`,
        icon: "fas fa-users",
        link: `/user/${userId}`,
      },
      [userIdToFriend]
    );

    res.send("Friend request sent.");
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not send friend request. Please try again.");
  }
});

router.post("/friend/reject", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var requestFrom = String(req.body.user);

    await models.FriendRequest.deleteOne({
      userId: requestFrom,
      targetId: userId,
    }).exec();

    res.send("Friend request rejected.");
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not reject friend request. Please try again.");
  }
});

router.post("/referred", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var referrer = String(req.body.referrer);
    var user = await models.User.findOne({ id: userId }).select("referrer");

    if (user.referrer) {
      res.sendStatus(200);
      return;
    }

    var referrerUser = await models.User.findOne({ id: referrer }).select("id");
    if (!referrerUser) {
      res.sendStatus(200);
      return;
    }

    const linkedAccountIds = await routeUtils.getAltAccountIds(userId);
    if (linkedAccountIds.includes(referrer)) {
      res.sendStatus(200);
      return;
    }

    await models.User.updateOne({ id: userId }, { $set: { referrer } }).exec();
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    res.sendStatus(200);
  }
});

router.post("/logout", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    // Record the logout IP/fingerprint too; alt links must survive a user
    // logging out from a shared device.
    try {
      await recordUserEvidence(userId, {
        source: "logout",
        ip: routeUtils.getIP(req),
        rawFingerprint: req.body && req.body.fingerprint,
      });
    } catch (e) {
      logger.error(e);
    }
    await models.Session.deleteMany({ "session.user.id": userId }).exec();
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not log out. Please try again.");
  }
});

// The signed-in user's Firebase email and sign-in providers (for the account
// settings: password and email changes need the "password" provider).
router.get("/account/auth", async function (req, res) {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    const user = await models.User.findOne({ id: userId, deleted: false }).select("fbUid");
    if (!user || !user.fbUid) {
      res.send({ email: null, providers: [] });
      return;
    }
    const fbUser = await fbAdmin.auth().getUser(user.fbUid);
    res.send({
      email: fbUser.email || null,
      providers: (fbUser.providerData || []).map((p) => p.providerId),
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load your sign-in details.");
  }
});

// Stores the account's new email after a Firebase email change. The client
// signs in with the new address and sends that fresh ID token; the server
// checks it (verified, same Firebase uid, allowed domain, not used by another
// account). The client never sets the email itself.
router.post("/account/email/sync", async function (req, res) {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    const idToken = String(req.body.idToken || "");
    let claims;
    try {
      claims = await fbAdmin.auth().verifyIdToken(idToken, true);
    } catch (e) {
      errors.unauthorized(res, "Please sign in with your new email again.");
      return;
    }

    const user = await models.User.findOne({ id: userId, deleted: false }).select(
      "id fbUid email"
    );
    const plan = planEmailSync({
      user,
      claims,
      allowedDomains: JSON.parse(process.env.EMAIL_DOMAINS || "[]"),
      takenByOther: await emailTakenByOther(models.User, user, claims.email),
      oldEmail: req.body.oldEmail,
    });
    if (!plan.ok) {
      errors.unprocessable(res, plan.error);
      return;
    }
    if (plan.changed) {
      await models.User.ensureAccountIndexes();
      await models.User.updateOne(
        { id: userId },
        { $set: { email: plan.emails, primaryEmailClaim: plan.email } }
      );
    }
    res.send({ email: plan.email, changed: plan.changed });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not update your email. Please try again.");
  }
});

router.post("/delete", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var dbId = req.session.user._id;
    var ip = routeUtils.getIP(req);

    if (!(await routeUtils.rateLimit(ip, "deleteAccount", res))) return;

    // await models.Session.deleteMany({ "session.user.id": userId }).exec();
    req.session.destroy();

    await models.ChannelOpen.deleteMany({ user: userId }).exec();
    await models.Notification.deleteMany({ user: userId }).exec();
    await models.Love.deleteMany({
      $or: [{ userId: userId }, { loveId: userId }],
    }).exec();
    await models.LoveRequest.deleteMany({
      $or: [{ userId: userId }, { loveId: userId }],
    }).exec();
    await models.DocSave.deleteMany({
      $or: [{ userIrd: userId }, { loveId: userId }],
    }).exec();
    await models.Friend.deleteMany({
      $or: [{ userId: userId }, { friendId: userId }],
    }).exec();
    await models.FriendRequest.deleteMany({
      $or: [{ userId: userId }, { friendId: userId }],
    }).exec();
    await models.InGroup.deleteMany({ user: dbId }).exec();

    // Clear vanity URL so it can be claimed by other users
    await models.VanityUrl.deleteMany({ userId: userId }).exec();
    await models.User.updateOne(
      { id: userId },
      { $unset: { "settings.vanityUrl": "" } }
    ).exec();

    await models.User.updateOne(
      { id: userId },
      {
        $set: {
          lastActive: 0,
          deleted: true,
          numFriends: 0,
        },
      }
    ).exec();

    await redis.setUserOffline(userId);
    await redis.deleteUserInfo(userId);

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not delete account. Please try again.");
  }
});

router.post("/appeals", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    if (!userId) {
      res.status(401).send("You must be logged in to submit an appeal.");
      return;
    }

    const { reportId, description } = req.body;

    if (!reportId || !description) {
      res.status(400).send("Report ID and description are required.");
      return;
    }

    // Validate report exists and belongs to user
    const report = await models.Report.findOne({
      id: reportId,
      reportedUserId: userId,
      status: "complete",
    }).lean();

    if (!report) {
      res
        .status(404)
        .send("Report not found or you don't have permission to appeal it.");
      return;
    }

    // Check if report has a violation (can't appeal dismissed reports)
    if (!report.finalRuling || !report.linkedViolationTicketId) {
      res.status(400).send("You can only appeal reports with violations.");
      return;
    }

    // Check if there's already a pending appeal for this report
    const existingAppeal = await models.Appeal.findOne({
      reportId: reportId,
      userId: userId,
      status: "pending",
    });

    if (existingAppeal) {
      res
        .status(400)
        .send("You already have a pending appeal for this violation.");
      return;
    }

    // Check if there's already an approved appeal (violation already removed)
    const approvedAppeal = await models.Appeal.findOne({
      reportId: reportId,
      userId: userId,
      status: "approved",
    });

    if (approvedAppeal) {
      res
        .status(400)
        .send("This violation has already been successfully appealed.");
      return;
    }

    // Rate limiting
    if (!(await routeUtils.rateLimit(userId, "fileAppeal", res))) return;

    // Create appeal
    const appeal = new models.Appeal({
      id: shortid.generate(),
      userId: userId,
      reportId: reportId,
      violationTicketId: report.linkedViolationTicketId,
      description: String(description).trim().slice(0, 5000),
      status: "pending",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    await appeal.save();

    // Create a report entry for the appeal (as if user is reporting themselves)
    const appealReport = new models.Report({
      id: shortid.generate(),
      reporterId: userId,
      reportedUserId: userId,
      rule: report.rule,
      description: `APPEAL: ${description}`,
      status: "open",
      assignees: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      history: [
        {
          status: "open",
          changedBy: userId,
          timestamp: Date.now(),
          action: "created",
          note: `Appeal for report ${reportId}`,
        },
      ],
      linkedAppealId: appeal.id,
    });

    await appealReport.save();

    logger.info(
      `Appeal ${appeal.id} created by user ${userId} for report ${reportId}`
    );

    // Send Discord notification (same as reports)
    try {
      const user = await models.User.findOne({
        id: userId,
        deleted: false,
      }).select("_id name");

      // Get report counts
      const openReportCount = await models.Report.countDocuments({
        status: "open",
      });
      const inProgressReportCount = await models.Report.countDocuments({
        status: "in-progress",
      });

      const title = `${user.name} appealing violation: https://ultimafia.com/policy/reports/${appealReport.id}`;
      let reportDetails = `\nNumber of open reports: ${openReportCount}\n`;
      reportDetails += `Number of in-progress reports: ${inProgressReportCount}`;

      const ping = "<@&1107343293848768622>\n";

      // Decode the Base64 webhook URL components
      const wht =
        "QTQ0dG9WSFA3UUNfSk1KbTZZTFh1Q05JT2xhLVoxanZqczhTRDE3WmQyOGktTU5kYmJlbzFCTVRPQzBnTmJKblMwRGM=";
      const whId = "MTMyODgwNjY5OTcxNjMxNzE5NQ==";
      const base = "aHR0cHM6Ly9kaXNjb3JkLmNvbS9hcGkvd2ViaG9va3Mv";

      const decodeBase64 = (str) =>
        Buffer.from(str, "base64").toString("utf-8");
      const webhookURL =
        decodeBase64(base) + decodeBase64(whId) + "/" + decodeBase64(wht);

      await axios.post(webhookURL, {
        content: `${ping}${title}${reportDetails}`,
        username: "SnitchBot",
      });
    } catch (discordError) {
      // Log but don't fail if Discord webhook fails
      logger.warn("Failed to send Discord notification:", discordError);
    }

    res.status(200).send({ appeal, appealReport });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not submit appeal. Please try again.");
  }
});

router.post("/poke", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.rateLimit(userId, "poke", res))) return;

    var targetId = String(req.body.targetId);

    if (userId === targetId) {
      res.status(400);
      res.send("You cannot poke yourself.");
      return;
    }

    // Confirm mutual friendship
    var friendship = await models.Friend.findOne({
      userId: userId,
      friendId: targetId,
    }).select("_id");

    if (!friendship) {
      res.status(400);
      res.send("You can only poke friends.");
      return;
    }

    // Check both users' disablePokes settings
    var [selfUser, targetUser] = await Promise.all([
      models.User.findOne({ id: userId, deleted: false }).select("settings -_id"),
      models.User.findOne({ id: targetId, deleted: false }).select("settings -_id"),
    ]);

    if (!targetUser) {
      res.status(400);
      res.send("User not found.");
      return;
    }

    if (selfUser?.settings?.disablePokes) {
      res.status(400);
      res.send("You have disabled pokes.");
      return;
    }

    if (targetUser.settings?.disablePokes) {
      res.status(400);
      res.send("This user has disabled pokes.");
      return;
    }

    // Look up existing poke
    var pair = pokePairIds(userId, targetId);
    var existingPoke = await models.Poke.findOne(pair);

    if (existingPoke) {
      if (existingPoke.status === "pending" && !isPokeExpired(existingPoke)) {
        res.status(400);
        res.send("You already have an active poke with this person.");
        return;
      }

      if (
        existingPoke.status === "dismissed" &&
        isDismissCooldownActive(existingPoke) &&
        existingPoke.from === userId
      ) {
        res.status(400);
        res.send("You cannot poke this person yet.");
        return;
      }
    }

    // Upsert poke
    await models.Poke.updateOne(pair, {
      $set: {
        ...pair,
        from: userId,
        to: targetId,
        status: "pending",
        count: 1,
        updatedAt: Date.now(),
        dismissedAt: null,
      },
    }, { upsert: true });

    var userName = await redis.getUserName(userId);
    await routeUtils.createNotification(
      {
        content: `${userName} poked you!`,
        icon: "fas fa-hand-pointer",
        link: `/user/${userId}`,
      },
      [targetId]
    );

    res.send("Poke sent!");
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not send poke. Please try again.");
  }
});

router.post("/poke/back", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.rateLimit(userId, "poke", res))) return;

    var targetId = String(req.body.targetId);

    var pair = pokePairIds(userId, targetId);
    var poke = await models.Poke.findOne(pair);

    if (!poke || poke.status !== "pending" || poke.to !== userId || isPokeExpired(poke)) {
      res.status(400);
      res.send("No active poke to respond to.");
      return;
    }

    // Check if either user has disabled pokes
    var [selfUser, targetUser] = await Promise.all([
      models.User.findOne({ id: userId, deleted: false }).select("settings -_id"),
      models.User.findOne({ id: targetId, deleted: false }).select("settings -_id"),
    ]);

    if (selfUser?.settings?.disablePokes || targetUser?.settings?.disablePokes) {
      res.status(400);
      res.send("Pokes are disabled.");
      return;
    }

    var maxPokes = 1000000;
    var newCount = Math.min(poke.count + 1, maxPokes);

    await models.Poke.updateOne(pair, {
      $set: {
        from: userId,
        to: targetId,
        count: newCount,
        updatedAt: Date.now(),
      },
    });

    var userName = await redis.getUserName(userId);
    await routeUtils.createNotification(
      {
        content: `${userName} poked you back!`,
        icon: "fas fa-hand-pointer",
        link: `/user/${userId}`,
      },
      [targetId]
    );

    res.send("Poked back!");
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not poke back. Please try again.");
  }
});

router.post("/poke/dismiss", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.rateLimit(userId, "poke", res))) return;

    var targetId = String(req.body.targetId);

    var pair = pokePairIds(userId, targetId);
    var poke = await models.Poke.findOne(pair);

    if (!poke || poke.status !== "pending" || poke.to !== userId || isPokeExpired(poke)) {
      res.status(400);
      res.send("No active poke to dismiss.");
      return;
    }

    await models.Poke.updateOne(pair, {
      $set: {
        status: "dismissed",
        dismissedAt: Date.now(),
        updatedAt: Date.now(),
      },
    });

    res.send("Poke dismissed.");
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not dismiss poke. Please try again.");
  }
});

module.exports = router;
