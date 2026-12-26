const bluebird = require("bluebird");
const redis = bluebird.promisifyAll(require("redis"));
const shortid = require("shortid");
const sha1 = require("sha1");
const models = require("../db/models");
const constants = require("../data/constants");
const Random = require("./../lib/Random");
const utils = require("../lib/Utils");
const dateOnly = require("../lib/dateOnly");
const { getRoundNextEvent } = require("./competitiveTiming");

var client = redis.createClient({
  url: process.env.REDIS_URL || "redis://redis:6379",
});

client.on("error", (e) => {
  throw e;
});
client.select(process.env.REDIS_DB || 0);

async function getUserDbId(userId) {
  const key = `user:${userId}:dbId`;
  const exists = await client.existsAsync(key);

  if (!exists) {
    const user = await models.User.findOne({ id: userId }).select("_id");

    if (user) {
      client.set(key, user._id);
      client.expire(key, 3600);
    }

    return user._id;
  } else return await client.get(key);
}

async function cacheSetups(userId) {
  const key = `user:${userId}:favSetups`;
  const exists = await client.existsAsync(key);

  if (!exists) {
    var user = await models.User.findOne({ id: userId, deleted: false })
      .select("favSetups")
      .populate({
        path: "favSetups",
        select: "id",
      });

    if (!user) return;

    var setups = user.favSetups.map((setup) => setup.id);

    for (let setup of setups) client.sadd(key, setup);

    client.expire(key, 3600);
  }
}

async function getFavSetups(userId) {
  await cacheSetups(userId);
  const key = `user:${userId}:favSetups`;
  return await client.smembersAsync(key);
}

async function getFavSetupsHashtable(userId) {
  var setups = {};
  const setupList = await getFavSetups(userId);

  for (let setup of setupList) setups[setup] = true;

  return setups;
}

async function updateFavSetup(userId, setupId) {
  await cacheSetups(userId);

  const key = `user:${userId}:favSetups`;
  const isMember = await client.sismemberAsync(key, setupId);
  var setup = await models.Setup.findOne({ id: setupId });

  if (setup && isMember) {
    var user = await models.User.findOne({ id: userId, deleted: false }).select(
      "_id"
    );

    if (!user) return "0";

    client.srem(key, setupId);
    models.User.updateOne(
      { id: userId },
      { $pull: { favSetups: setup._id } }
    ).exec();
    models.Setup.updateOne({ id: setupId }, { $inc: { favorites: -1 } }).exec();

    return "-1";
  } else if (setup) {
    var favSetupCount = await client.scardAsync(key);

    if (favSetupCount > constants.maxFavSetups) return "-2";

    var user = await models.User.findOne({ id: userId, deleted: false }).select(
      "_id"
    );

    if (!user) return "0";

    client.sadd(key, setupId);
    client.expire(key, 3600);
    models.User.updateOne(
      { id: userId },
      { $push: { favSetups: setup._id } }
    ).exec();
    models.Setup.updateOne({ id: setupId }, { $inc: { favorites: 1 } }).exec();

    return "1";
  } else return "0";
}

async function userCached(userId) {
  return client.existsAsync(`user:${userId}:info:id`);
}

async function invalidateCachedUser(userId) {
  client.del(`user:${userId}:info:id`);
}

function deleteKeysByPattern(pattern) {
  let cursor = "0";

  function scanAndDel() {
    // The arguments to scan in v3 are typically in the order: cursor, [options...]
    client.scan(cursor, "MATCH", pattern, "COUNT", 100, function (err, reply) {
      // Reply in v3 is an array: [new_cursor, [list_of_keys]]
      cursor = reply[0];
      const keys = reply[1];

      if (keys.length > 0) {
        client.unlink(keys, function (delErr, response) {
          if (delErr) {
            console.error(`Error deleting keys: ${delErr}`);
          }
        });
      }

      // continue scanning if the cursor is not '0'
      if (cursor !== "0") {
        // recurse to get the next batch
        scanAndDel();
      }
    });
  }

  scanAndDel(); // start recursion
}

async function invalidateAllCachedUsers() {
  await deleteKeysByPattern("user:*:info:id");
}

function isSettingsFlagEnabled(settings, flag) {
  const value = settings && settings[flag];
  return value === true || value === "true";
}

async function userInDonorGroup(userId) {
  const [donorGroup, user] = await Promise.all([
    models.Group.findOne({ name: "Donor" }).select("_id").lean().exec(),
    models.User.findOne({ id: userId, deleted: false }).select("_id").lean().exec(),
  ]);

  if (!donorGroup || !user) return false;

  return !!(await models.InGroup.exists({
    user: user._id,
    group: donorGroup._id,
  }));
}

async function cacheUserInfo(userId, reset) {
  var exists = await userCached(userId);

  if (!exists || reset) {
    const maxOwnedCustomEmotes =
      constants.maxOwnedCustomEmotes + constants.maxOwnedCustomEmotesExtra;
    const maxOwnedCustomStickers = constants.maxOwnedCustomStickers;

    var user = await models.User.findOne({ id: userId, deleted: false })
      .select(
        "_id id name avatar deathSound deathSoundExt banner forumBanner profileBackground blockedUsers settings customEmotes customStickers itemsOwned nameChanged bdayChanged birthday pronouns achievements goldHearts points dailyChallengesCompleted dailyChallenges joined lastActive guest"
      )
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
      ]);

    if (!user) return false;

    // Count the total games played - games are retained in this array even if they expire
    const aggregation = await models.User.aggregate([
      { $match: { _id: user._id } },
      { $project: { count: { $size: "$games" } } },
    ]);
    var gamesPlayed = 0;
    aggregation.forEach((match) => (gamesPlayed = match.count));

    user = user.toJSON();
    utils.remapCustomEmotes(user, userId);
    utils.remapCustomStickers(user, userId);

    // Fetch vanity URL
    const vanityUrl = await models.VanityUrl.findOne({
      userId: userId,
    }).select("url -_id");

    await client.setAsync(`user:${userId}:info:id`, userId);
    await client.setAsync(`user:${userId}:info:name`, user.name);
    await client.setAsync(`user:${userId}:info:avatar`, user.avatar || false);
    await client.setAsync(
      `user:${userId}:info:deathSound`,
      user.deathSound || false
    );
    await client.setAsync(
      `user:${userId}:info:deathSoundExt`,
      user.deathSoundExt || "ogg"
    );
    await client.setAsync(
      `user:${userId}:info:forumBanner`,
      user.forumBanner || false
    );
    await client.setAsync(
      `user:${userId}:info:profileBackground`,
      user.profileBackground || false
    );
    await client.setAsync(
      `user:${userId}:info:vanityUrl`,
      vanityUrl ? vanityUrl.url : ""
    );
    await client.setAsync(`user:${userId}:info:nameChanged`, user.nameChanged);
    await client.setAsync(`user:${userId}:info:bdayChanged`, user.bdayChanged);
    await client.setAsync(
      `user:${userId}:info:birthday`,
      dateOnly.normalizeBirthday(user.birthday) || ""
    );
    await client.setAsync(`user:${userId}:info:pronouns`, user.pronouns);
    await client.setAsync(`user:${userId}:info:gamesPlayed`, gamesPlayed);
    await client.setAsync(`user:${userId}:info:joined`, user.joined || 0);
    await client.setAsync(`user:${userId}:info:lastActive`, user.lastActive || 0);
    await client.setAsync(`user:${userId}:info:goldHearts`, user.goldHearts);
    await client.setAsync(`user:${userId}:info:points`, user.points);
    await client.setAsync(
      `user:${userId}:info:dailyChallenges`,
      JSON.stringify(user.dailyChallenges || [])
    );
    await client.setAsync(
      `user:${userId}:info:blockedUsers`,
      JSON.stringify(user.blockedUsers || [])
    );
    await client.setAsync(
      `user:${userId}:info:settings`,
      JSON.stringify(user.settings)
    );
    await client.setAsync(
      `user:${userId}:info:itemsOwned`,
      JSON.stringify(user.itemsOwned)
    );

    var inGroups = await models.InGroup.find({ user: user._id }).populate(
      "group",
      "id name rank badge badgeColor -_id"
    );
    var groups = inGroups.map((inGroup) => inGroup.toJSON().group);
    if (isSettingsFlagEnabled(user.settings, "hideDonorBadge")) {
      groups = groups.filter((group) => group.name !== "Donor");
    }
    await client.setAsync(`user:${userId}:info:groups`, JSON.stringify(groups));
    await client.setAsync(`user:${userId}:info:guest`, user.guest ? "true" : "false");
  }

  client.expire(`user:${userId}:info:id`, 3600);
  client.expire(`user:${userId}:info:name`, 3600);
  client.expire(`user:${userId}:info:avatar`, 3600);
  client.expire(`user:${userId}:info:deathSound`, 3600);
  client.expire(`user:${userId}:info:deathSoundExt`, 3600);
  client.expire(`user:${userId}:info:forumBanner`, 3600);
  client.expire(`user:${userId}:info:profileBackground`, 3600);
  client.expire(`user:${userId}:info:vanityUrl`, 3600);
  client.expire(`user:${userId}:info:nameChanged`, 3600);
  client.expire(`user:${userId}:info:bdayChanged`, 3600);
  client.expire(`user:${userId}:info:birthday`, 3600);
  client.expire(`user:${userId}:info:pronouns`, 3600);
  client.expire(`user:${userId}:info:gamesPlayed`, 3600);
  client.expire(`user:${userId}:info:joined`, 3600);
  client.expire(`user:${userId}:info:lastActive`, 3600);
  client.expire(`user:${userId}:info:goldHearts`, 3600);
  client.expire(`user:${userId}:info:points`, 3600);
  client.expire(`user:${userId}:info:dailyChallenges`, 3600);
  client.expire(`user:${userId}:info:blockedUsers`, 3600);
  client.expire(`user:${userId}:info:settings`, 3600);
  client.expire(`user:${userId}:info:itemsOwned`, 3600);
  client.expire(`user:${userId}:info:groups`, 3600);
  client.expire(`user:${userId}:info:guest`, 3600);

  return true;
}

async function deleteUserInfo(userId) {
  await client.delAsync(`user:${userId}:info:id`);
  await client.delAsync(`user:${userId}:info:name`);
  await client.delAsync(`user:${userId}:info:avatar`);
  await client.delAsync(`user:${userId}:info:deathSound`);
  await client.delAsync(`user:${userId}:info:deathSoundExt`);
  await client.delAsync(`user:${userId}:info:forumBanner`);
  await client.delAsync(`user:${userId}:info:profileBackground`);
  await client.delAsync(`user:${userId}:info:vanityUrl`);
  await client.delAsync(`user:${userId}:info:nameChanged`);
  await client.delAsync(`user:${userId}:info:bdayChanged`);
  await client.delAsync(`user:${userId}:info:birthday`);
  await client.delAsync(`user:${userId}:info:pronouns`);
  await client.delAsync(`user:${userId}:info:gamesPlayed`);
  await client.delAsync(`user:${userId}:info:joined`);
  await client.delAsync(`user:${userId}:info:lastActive`);
  await client.delAsync(`user:${userId}:info:goldHearts`);
  await client.delAsync(`user:${userId}:info:points`);
  await client.delAsync(`user:${userId}:info:dailyChallenges`);
  await client.delAsync(`user:${userId}:info:status`);
  await client.delAsync(`user:${userId}:info:blockedUsers`);
  await client.delAsync(`user:${userId}:info:settings`);
  await client.delAsync(`user:${userId}:info:itemsOwned`);
  await client.delAsync(`user:${userId}:info:groups`);
  await client.delAsync(`user:${userId}:info:guest`);
}

async function getUserInfo(userId) {
  const exists = await cacheUserInfo(userId);
  if (!exists) return;

  // Using promise.all speeds up performance because it's parallel
  const fetchResults = await Promise.all(
    [
      `user:${userId}:info:id`,
      `user:${userId}:info:name`,
      `user:${userId}:info:avatar`,
      `user:${userId}:info:deathSound`,
      `user:${userId}:info:deathSoundExt`,
      `user:${userId}:info:forumBanner`,
      `user:${userId}:info:profileBackground`,
      `user:${userId}:info:nameChanged`,
      `user:${userId}:info:bdayChanged`,
      `user:${userId}:info:birthday`,
      `user:${userId}:info:pronouns`,
      `user:${userId}:info:gamesPlayed`,
      `user:${userId}:info:joined`,
      `user:${userId}:info:lastActive`,
      `user:${userId}:info:goldHearts`,
      `user:${userId}:info:points`,
      `user:${userId}:info:dailyChallenges`,
      `user:${userId}:info:status`,
      `user:${userId}:info:blockedUsers`,
      `user:${userId}:info:settings`,
      `user:${userId}:info:itemsOwned`,
      `user:${userId}:info:groups`,
      `user:${userId}:info:achievements`,
      `user:${userId}:info:vanityUrl`,
      `user:${userId}:info:guest`,
    ].map((k) => client.getAsync(k))
  );

  const [
    id,
    name,
    avatar,
    deathSound,
    deathSoundExt,
    forumBanner,
    profileBackground,
    nameChanged,
    bdayChanged,
    birthday,
    pronouns,
    gamesPlayed,
    joined,
    lastActive,
    goldHearts,
    points,
    dailyChallenges,
    status,
    blockedUsers,
    settings,
    itemsOwned,
    groups,
    achievements,
    vanityUrl,
    guest,
  ] = fetchResults;

  const info = {};
  info.id = id;
  info.name = name;
  info.avatar = avatar === "true";
  info.deathSound = deathSound === "true";
  info.deathSoundExt = deathSoundExt || "ogg";
  info.forumBanner = forumBanner === "true";
  info.profileBackground = profileBackground === "true";
  info.nameChanged = nameChanged === "true";
  info.bdayChanged = bdayChanged === "true";
  info.birthday = dateOnly.normalizeBirthday(birthday);
  info.isBirthday = dateOnly.isBirthdayOn(info.birthday);
  info.pronouns = pronouns;
  info.gamesPlayed = gamesPlayed;
  info.joined = Number(joined || 0);
  info.lastActive = Number(lastActive || 0);
  info.goldHearts = goldHearts;
  info.points = points;
  info.dailyChallenges = JSON.parse(dailyChallenges || "[]");
  info.status = status;
  info.blockedUsers = JSON.parse(blockedUsers || "[]");
  info.settings = JSON.parse(settings || "{}");
  // Stickers are remapped onto settings at cache time. Caches written before
  // that feature lack the key; recache once so /api/user/info matches game join.
  if (info.settings.customStickers === undefined) {
    await cacheUserInfo(userId, true);
    const refreshedSettings = await client.getAsync(
      `user:${userId}:info:settings`
    );
    info.settings = JSON.parse(refreshedSettings || "{}");
  }
  info.itemsOwned = JSON.parse(itemsOwned || "{}");
  info.groups = JSON.parse(groups || "[]");
  info.achievements = achievements;
  if (guest === "true") info.guest = true;

  if (vanityUrl) info.vanityUrl = vanityUrl;

  return info;
}

async function getUserInfoBulk(userIds) {
  if (!Array.isArray(userIds)) {
    throw new Error("userIds must be an array");
  }

  const promises = userIds.map((userId) => getUserInfo(userId));
  const results = await Promise.all(promises);

  const map = {};
  userIds.forEach((userId, i) => {
    map[userId] = results[i];
  });

  return map;
}

async function getBasicUserInfo(userId, delTemplate) {
  var exists = await cacheUserInfo(userId);

  if (!exists && !delTemplate) return;
  else if (!exists && delTemplate) {
    return {
      id: userId,
      name: "[deleted]",
      avatar: false,
      status: "offline",
      groups: [],
      settings: {},
    };
  }

  var info = {};
  info.id = await client.getAsync(`user:${userId}:info:id`);
  info.name = await client.getAsync(`user:${userId}:info:name`);
  info.avatar = (await client.getAsync(`user:${userId}:info:avatar`)) == "true";
  info.forumBanner =
    (await client.getAsync(`user:${userId}:info:forumBanner`)) == "true";
  info.joined = Number((await client.getAsync(`user:${userId}:info:joined`)) || 0);
  info.lastActive = Number(
    (await client.getAsync(`user:${userId}:info:lastActive`)) || 0
  );
  info.status = await client.getAsync(`user:${userId}:info:status`);
  info.groups = JSON.parse(await client.getAsync(`user:${userId}:info:groups`));
  if ((await client.getAsync(`user:${userId}:info:guest`)) === "true") info.guest = true;

  const vanityUrl = await client.getAsync(`user:${userId}:info:vanityUrl`);
  if (vanityUrl) {
    info.vanityUrl = vanityUrl;
  }

  var settings = JSON.parse(
    await client.getAsync(`user:${userId}:info:settings`)
  );
  info.settings = {
    nameColor: settings?.nameColor,
    textColor: settings?.textColor,
  };

  return info;
}

// The user's custom emotes and stickers, keyed by ":name:" (as remapped by
// cacheUserInfo). Chat uses these to render a sender's own emotes/stickers.
async function getUserCustomEmotes(userId) {
  var exists = await cacheUserInfo(userId);
  if (!exists) return { customEmotes: {}, customStickers: {} };

  var settings = JSON.parse(
    (await client.getAsync(`user:${userId}:info:settings`)) || "{}"
  );
  return {
    customEmotes: (settings && settings.customEmotes) || {},
    customStickers: (settings && settings.customStickers) || {},
  };
}

async function getUserName(userId) {
  var exists = await cacheUserInfo(userId);

  if (!exists) return;

  return await client.getAsync(`user:${userId}:info:name`);
}

async function getUserStatus(userId) {
  var exists = await cacheUserInfo(userId);

  if (!exists) return;

  var status = await client.getAsync(`user:${userId}:info:status`);
  return status || "offline";
}

async function getBlockedUsers(userId) {
  var exists = await cacheUserInfo(userId);

  if (!exists) return;

  var blockedUsers = await client.getAsync(`user:${userId}:info:blockedUsers`);
  return JSON.parse(blockedUsers || "[]");
}

async function getUserSettings(userId) {
  var exists = await cacheUserInfo(userId);

  if (!exists) return;

  var settings = await client.getAsync(`user:${userId}:info:settings`);
  return JSON.parse(settings || "{}");
}

async function getUserItemsOwned(userId) {
  var exists = await cacheUserInfo(userId);

  if (!exists) return;

  var settings = await client.getAsync(`user:${userId}:info:itemsOwned`);
  return JSON.parse(settings || "{}");
}

async function createAuthToken(userId, evidence) {
  const token = sha1(Random.randFloat());
  const key = `token:${token}`;

  await client.setAsync(key, userId);
  client.expire(key, 5);

  if (evidence) {
    const evidenceKey = `token:${token}:evidence`;
    await client.setAsync(evidenceKey, JSON.stringify(evidence));
    client.expire(evidenceKey, 5);
  }

  return token;
}

async function authenticateToken(token) {
  const key = `token:${token}`;
  const userId = await client.getAsync(key);
  return userId;
}

// IP/fingerprint evidence attached to an auth token by /api/game/:id/connect.
async function getAuthTokenEvidence(token) {
  const key = `token:${token}:evidence`;
  const value = await client.getAsync(key);
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch (e) {
    return null;
  }
}

async function getLeaderBoardStat(field) {
  const key = `leaderboard:${field}`;

  const cachedLeaderboard = await client.getAsync(key);
  if (cachedLeaderboard) {
    // Got cached result, no need to perform query
    return JSON.parse(cachedLeaderboard);
  } else {
    var sortBy = {};
    sortBy[field] = -1;

    // Query the top 100 users for a given field
    const leadingUsers = await models.User.find({ deleted: false })
      .select(
        "id name avatar kudos karma championshipPoints achievementCount winRate dailyChallengesCompleted _id"
      )
      .sort(sortBy)
      .limit(100);

    // Cache the result in redis so that we don't have to do the query again for a little bit
    await client.setAsync(key, JSON.stringify(leadingUsers));

    // Causes leaderboards update every 2 minutes
    client.expire(key, 120);

    return leadingUsers;
  }
}

/*
 * Gets the setup that appears in the ez-host feature.
 * - New players should retrieve the classic setup
 * - Everyone one else gets an hourly rotating setup from the featured setups
 *
 * @param featuredCategory either "classic", "main", or "minigames"
 */
async function getFeaturedSetup(featuredCategory) {
  const key = `game:featuredSetup:${featuredCategory}`;

  var setup = await client.getAsync(key);
  if (setup) {
    // Got cached result, no need to perform query
    return JSON.parse(setup);
  } else {
    if (featuredCategory === "classic") {
      // If the featuredCategory is classic, then we need to find *the* classic setup in the database
      setup = await models.Setup.findOne({
        // case sensitive, name is included in search for performance since it's indexed
        name: "Classic",

        // A bit hacky but the roles are alphabetically sorted so hey it works
        roles: '[{"Cop:":1,"Doctor:":1,"Villager:":3,"Mafioso:":2}]',

        // ranked: true should prevent stale classic setups from being searched
        ranked: true,
      }).select(
        "id gameType name roles closed useRoleGroups roleGroupSizes count total -_id"
      );
    } else {
      let filter = {
        featured: true,
      };

      // I would ideally like to incorporate setup tags into this one day so that tags can help separate featured setups for different lobbies
      // For now, only minigames is separated
      if (featuredCategory === "minigames") {
        filter.gameType = { $ne: "Mafia" };
      } else {
        filter.gameType = "Mafia";
      }

      var setups = await models.Setup.find(filter)
        .sort({ _id: -1 })
        .limit(100)
        .select(
          "id gameType name roles closed useRoleGroups roleGroupSizes count total featured -_id"
        )
        .populate("creator", "id name avatar tag -_id");

      const hoursSinceEpoch = Math.floor(Date.now() / (1000 * 60 * 60));
      const index = hoursSinceEpoch % setups.length;

      setup = setups[index];
    }

    if (!setup) {
      return null;
    }

    // Cache the result in redis so that we don't have to do the query again for a little bit
    await client.setAsync(key, JSON.stringify(setup));

    // Allow cache to expire every ten minutes (an hour expiration could cause setups to be skipped)
    client.expire(key, 600);

    return setup;
  }
}

async function _getCompRoundInfo(seasonNumber = null, roundNumber = null) {
  let roundInfo = {
    seasonNumber: null,
    seasonPaused: false,
    round: null,
    allowedSetups: [],
    gameCompletions: [],
    // setupId -> number of completed competitive games this round
    // (unique games only; excludes veg/broken/refunded/invalid)
    setupPlayCounts: {},
    standings: [],
    users: {},
    nextEvent: null,
  };

  let seasonQuery = { completed: false };
  if (seasonNumber) {
    seasonQuery = { number: seasonNumber };
  }

  const season = await models.CompetitiveSeason.findOne(seasonQuery)
    .select("-_id setups setupOrder number paused")
    .populate([
      {
        path: "setups",
        select: "-_id -__v",
      },
    ])
    .sort({ number: -1 })
    .lean();

  if (!season) {
    return roundInfo;
  }

  roundInfo.seasonNumber = season.number;
  roundInfo.seasonPaused = season.paused;

  let roundQuery = {
    season: roundInfo.seasonNumber,
    accounted: false,
    number: { $gt: 0 },
  };
  if (roundNumber) {
    roundQuery = { season: roundInfo.seasonNumber, number: roundNumber };
    // Still filter out round 0 even if explicitly requested
    if (roundNumber <= 0) {
      return roundInfo;
    }
  }

  const specifiedRound =
    Number.isFinite(roundNumber) && roundNumber > 0;

  // Get the current round, if any (unaccounted = in progress or awaiting finalization)
  roundInfo.round = await models.CompetitiveRound.findOne(roundQuery)
    .select("-_id")
    .sort({ number: -1 })
    .lean();

  // Completed seasons have no unaccounted rounds — for "latest", show the final round instead
  if (!roundInfo.round && !specifiedRound) {
    roundInfo.round = await models.CompetitiveRound.findOne({
      season: roundInfo.seasonNumber,
      number: { $gt: 0 },
    })
      .select("-_id")
      .sort({ number: -1 })
      .lean();
  }

  if (!roundInfo.round) {
    return roundInfo;
  }

  // Validate round number is valid (rounds are 1-indexed, setupOrder is 0-indexed)
  const roundIndex = roundInfo.round.number - 1;
  if (roundIndex < 0 || roundIndex >= season.setupOrder.length) {
    // Invalid round number, return empty allowedSetups
    roundInfo.allowedSetups = [];
    return roundInfo;
  }

  roundInfo.allowedSetups = season.setupOrder[roundIndex].map(
    (setupNumber) => season.setups[setupNumber]
  );

  roundInfo.gameCompletions = await models.CompetitiveGameCompletion.aggregate([
    {
      $match: {
        season: roundInfo.seasonNumber,
        round: roundInfo.round.number,
        valid: true,
      },
    },
    {
      $group: {
        _id: "$game",
        game: { $first: "$game" },
        day: { $first: "$day" },
        valid: { $first: "$valid" },
        pointsEarnedByPlayers: {
          $push: {
            userId: "$userId",
            points: "$points",
          },
        },
      },
    },
    {
      $lookup: {
        from: "games",
        localField: "_id",
        foreignField: "_id",
        as: "game",
      },
    },
    { $unwind: { path: "$game" } },
   	{
      $project: {
        "game.history": 0,
      }
    },
    {
      $lookup: {
        from: "setups",
        localField: "game.setup",
        foreignField: "_id",
        as: "game.setup",
      },
    },
    { $unwind: { path: "$game.setup" } },
  ]);

  for (let gameCompletion of roundInfo.gameCompletions) {
    gameCompletion.game.status = "Finished";
  }

  // Count completed games per setup for the selected round.
  // gameCompletions is already unique-by-game and valid:true only, and
  // CompetitiveGameCompletion is only written when a competitive game finishes
  // without being demoted (veg/leave integrity break).
  const setupPlayCounts = {};
  for (const gameCompletion of roundInfo.gameCompletions) {
    const setup = gameCompletion.game && gameCompletion.game.setup;
    if (!setup) continue;
    const setupId = setup.id || String(setup._id);
    if (!setupId) continue;
    setupPlayCounts[setupId] = (setupPlayCounts[setupId] || 0) + 1;
  }
  roundInfo.setupPlayCounts = setupPlayCounts;

  // Accumulate points by user ID
  for (const gameCompletion of roundInfo.gameCompletions) {
    for (const pointsEarnedByPlayer of gameCompletion.pointsEarnedByPlayers) {
      const userId = pointsEarnedByPlayer.userId;
      if (roundInfo.users[userId] === undefined) {
        roundInfo.users[userId] = {
          points: 0,
          gamesPlayed: 0,
          user: null,
        };
      }
      roundInfo.users[userId].points += pointsEarnedByPlayer.points;
      roundInfo.users[userId].gamesPlayed += 1;
    }
  }

  // This performance optimization fetches all user info in parallel
  const usersBulk = await getUserInfoBulk(Object.keys(roundInfo.users));
  Object.keys(roundInfo.users).forEach((userId) => {
    roundInfo.users[userId].user = usersBulk[userId];
  });

  // Sort scores in descending order, then convert to map to determine ranking. This accounts for ties
  let scores = [];
  let rankings = {};
  for (let userId of Object.keys(roundInfo.users)) {
    scores.push(roundInfo.users[userId].points);
  }
  scores.sort((a, b) => b - a);
  scores.forEach((score, i) => {
    if (rankings[score] === undefined) {
      rankings[score] = i;
    }
  });

  // Finally, create a points sorted array of user standings
  roundInfo.standings = Object.keys(roundInfo.users).map((userId) => {
    const userStanding = roundInfo.users[userId];
    return {
      userId: userId,
      ranking: rankings[userStanding.points],
      points: userStanding.points,
    };
  });
  roundInfo.standings.sort((a, b) => a.ranking - b.ranking);

  roundInfo.nextEvent = getRoundNextEvent(roundInfo.round);
  return roundInfo;
}

async function getCompRoundInfo(
  seasonNumber = null,
  roundNumber = null,
  useCache = true
) {
  const key = `competitive:season:${
    seasonNumber ? seasonNumber : "latest"
  }:round:${roundNumber ? roundNumber : "latest"}`;
  let roundInfo = await client.getAsync(key);
  if (useCache && roundInfo) {
    // Got cached result, no need to perform query
    return JSON.parse(roundInfo);
  } else {
    roundInfo = await _getCompRoundInfo(seasonNumber, roundNumber);

    // Cache the result in redis so that we don't have to do the query again for a little bit
    await client.setAsync(key, JSON.stringify(roundInfo));

    // Refresh results every this many seconds
    client.expire(key, 30);

    return roundInfo;
  }
}

async function invalidateCompRoundCache(seasonNumber, roundNumber) {
  const key = `competitive:season:${seasonNumber}:round:${roundNumber}`;
  const latestKey = "competitive:season:latest:round:latest";
  await client.delAsync(key);
  await client.delAsync(latestKey);
}

function competitivePendingKey(season, round) {
  return `competitive:season:${season}:round:${round}:pending`;
}

async function markCompetitiveResultPending(season, round, gameId, endedAt) {
  const key = competitivePendingKey(season, round);
  await client.zaddAsync(key, endedAt, gameId);
  await client.expireAsync(key, 7 * 24 * 60 * 60);
}

async function clearCompetitiveResultPending(season, round, gameId) {
  await client.zremAsync(competitivePendingKey(season, round), gameId);
}

async function hasPendingCompetitiveResults(season, round, before) {
  const key = competitivePendingKey(season, round);
  const games = await client.zrangebyscoreAsync(key, "-inf", `(${before}`);
  if (!games.length) return false;
  const statuses = await client.mgetAsync(games.map((id) => `game:${id}:status`));
  // Broken or removed games cannot publish a score. Drop stale markers so a
  // departed worker cannot block the round's daily heart grant.
  const abandoned = games.filter((_, i) => !statuses[i] || statuses[i] === "Broken");
  if (abandoned.length) await client.zremAsync(key, ...abandoned);
  return games.length !== abandoned.length;
}

async function gameExists(gameId) {
  return (await client.sismemberAsync("games", gameId)) != 0;
}

async function inGame(userId) {
  const gameId = await client.getAsync(`user:${userId}:game`);
  return gameId || false;
}

// The account can keep its seat for postgame chat after play has ended.
async function getActiveGameId(userId) {
  const gameId = await inGame(userId);
  if (!gameId) return null;

  const [status, state] = await client.mgetAsync([
    `game:${gameId}:status`,
    `game:${gameId}:gameState`,
  ]);
  return (status === "Open" || status === "In Progress") && state !== "Postgame"
    ? gameId
    : null;
}

async function hostingScheduled(userId) {
  const gameId = await client.getAsync(`user:${userId}:scheduled`);
  return gameId || false;
}

async function getCreatingGame(userId) {
  const val = await client.getAsync(`creatingGame:${userId}`);
  return val != null && val != 0;
}

async function getSetCreatingGame(userId) {
  const key = `creatingGame:${userId}`;
  const newVal = await client.incrAsync(key);
  client.expire(key, Number(process.env.GAME_CREATION_TIMEOUT) / 1000 + 1);
  return newVal - 1 != 0;
}

async function unsetCreatingGame(userId) {
  const key = `creatingGame:${userId}`;
  const newVal = await client.decrAsync(key);

  if (newVal <= 0) await client.delAsync(key);
}

// Postgame rehost: `rehost:<oldGameId>` holds "pending:<token>" while one
// request is creating the new lobby, then the new lobby's id. SET NX makes the
// first claim win; every later request reads the value instead.
const REHOST_DONE_TTL = 24 * 60 * 60;

async function claimRehost(oldGameId, token, ttlSeconds) {
  const ok = await client.setAsync(
    `rehost:${oldGameId}`,
    `pending:${token}`,
    "EX",
    ttlSeconds,
    "NX"
  );
  return ok === "OK";
}

async function getRehost(oldGameId) {
  return (await client.getAsync(`rehost:${oldGameId}`)) || null;
}

async function finishRehost(oldGameId, newGameId) {
  await client.setAsync(
    `rehost:${oldGameId}`,
    String(newGameId),
    "EX",
    REHOST_DONE_TTL
  );
}

// Drop a claim that never produced a lobby, but only if it is still ours.
async function releaseRehost(oldGameId, token) {
  await client.evalAsync(
    "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
    1,
    `rehost:${oldGameId}`,
    `pending:${token}`
  );
}

async function setHostingScheduled(userId, gameId) {
  if (hostingScheduled(userId)) return;

  await client.setAsync(`user:${userId}:scheduled`, gameId);
}

async function clearHostingScheduled(userId) {
  await client.delAsync(`user:${userId}:scheduled`);
}

// Admission only needs routing, access settings and the block-check roster.
// Pipeline these reads instead of fetching the full lobby card field by field.
async function getGameConnectionInfo(gameId) {
  const prefix = `game:${gameId}:`;
  const replies = await client.batch()
    .sismember("games", gameId)
    .mget(["type", "port", "hostId", "lobby", "settings"].map(key => prefix + key))
    .smembers(prefix + "players")
    .execAsync();
  // A failed roster read must never turn into an empty block check.
  for (const reply of replies) if (reply instanceof Error) throw reply;
  const [exists, [type, port, hostId, lobby, rawSettings], seated] = replies;
  if (!exists) return;
  const settings = JSON.parse(rawSettings || "{}");
  const players = settings.scheduled && settings.scheduled >= Date.now()
    ? await getGameReservations(gameId)
    : seated;
  return { type, port, hostId, lobby, settings, players };
}

async function getGameInfo(gameId, idsOnly) {
  if (!(await gameExists(gameId))) return;

  var info = {};

  info.id = gameId;
  info.type = await client.getAsync(`game:${gameId}:type`);
  info.port = await client.getAsync(`game:${gameId}:port`);
  info.status = await client.getAsync(`game:${gameId}:status`);
  info.hostId = await client.getAsync(`game:${gameId}:hostId`);
  info.lobby = await client.getAsync(`game:${gameId}:lobby`);
  info.spectatorCount = await client.getAsync(`game:${gameId}:spectatorCount`);
  info.gameState = await client.getAsync(`game:${gameId}:gameState`);
  info.winnersInfo = JSON.parse(
    (await client.getAsync(`game:${gameId}:winnersInfo`)) || "{}"
  );
  info.lobbyName = await client.getAsync(`game:${gameId}:lobbyName`);
  info.settings = JSON.parse(
    (await client.getAsync(`game:${gameId}:settings`)) || "{}"
  );
  info.createTime = Number(await client.getAsync(`game:${gameId}:createTime`));
  info.startTime = Number(await client.getAsync(`game:${gameId}:startTime`));
  info.webhookPublished = await client.existsAsync(
    `game:${gameId}:webhookPublished`
  );
  info.setup = info.settings.setup;

  if (!info.settings.scheduled || info.settings.scheduled < Date.now()){
    info.players = (await client.smembersAsync(`game:${gameId}:players`)) || [];
    info.spectators = (await client.smembersAsync(`game:${gameId}:spectators`)) || [];
  }
  else{ 
    info.players = await getGameReservations(gameId);
    info.spectators = [];
  }

  if (!idsOnly) {
    var newPlayers = [];

    for (let playerId of info.players) {
      let userInfo = await getBasicUserInfo(playerId);

      if (userInfo) newPlayers.push(userInfo);
      else {
        newPlayers.push({
          name: "[Guest]",
          id: "",
          avatar: false,
        });
      }
    }

    info.players = newPlayers;
  var newSpectators = [];

    for (let playerId of info.spectators) {
      let userInfo = await getBasicUserInfo(playerId);

      if (userInfo) newSpectators.push(userInfo);
      else {
        newSpectators.push({
          name: "[Guest]",
          id: "",
          avatar: false,
        });
      }
    }

    info.spectators = newSpectators;
  }

  return info;
}

// User ids that are dead in a game. The game server keeps this set current
// as deaths and revivals are processed; modules/dmGate.js reads it.
async function setPlayerDead(gameId, userId, dead) {
  if (!gameId || !userId) return;
  if (dead) await client.saddAsync(`game:${gameId}:dead`, userId);
  else await client.sremAsync(`game:${gameId}:dead`, userId);
}

async function getDeadPlayers(gameId) {
  if (!gameId) return [];
  return (await client.smembersAsync(`game:${gameId}:dead`)) || [];
}

async function getPlayerGameInfo(playerId) {
  const gameId = await inGame(playerId);
  return await getGameInfo(gameId);
}

async function getGamePort(gameId) {
  return await client.getAsync(`game:${gameId}:port`);
}

async function getGameType(gameId) {
  return await client.getAsync(`game:${gameId}:type`);
}

async function getGameReservations(gameId, start, stop) {
  start = start != null ? start : 0;
  stop = stop != null ? stop : -1;
  return await client.zrangeAsync(`game:${gameId}:reservations`, start, stop);
}

async function setGameStatus(gameId, status) {
  await client.setAsync(`game:${gameId}:status`, status);

  if (status == "In Progress")
    await client.setAsync(`game:${gameId}:startTime`, Date.now());
}

async function setGameHost(gameId, hostId) {
  await client.setAsync(`game:${gameId}:hostId`, hostId);
}

// A game belongs to one worker. Serialize its lobby edits so changing a setup
// and a map together cannot overwrite either half of the saved settings.
const pendingSettings = new Map();
async function updateGameSettings(gameId, patch) {
  const key = `game:${gameId}:settings`;
  const previous = pendingSettings.get(gameId) || Promise.resolve();
  const write = previous.catch(() => {}).then(async () => {
    const settings = await client.getAsync(key);
    if (!settings) return;
    await client.setAsync(key, JSON.stringify({ ...JSON.parse(settings), ...patch }), "XX");
  });
  pendingSettings.set(gameId, write);
  try {
    await write;
  } finally {
    if (pendingSettings.get(gameId) === write) pendingSettings.delete(gameId);
  }
}

function setGameSetup(gameId, setup) {
  return updateGameSettings(gameId, { setup });
}

function setGameTypeOptions(gameId, gameTypeOptions) {
  return updateGameSettings(gameId, { gameTypeOptions });
}

async function getOpenGames(gameType) {
  var allGames = await client.smembersAsync("games");
  var games = [];

  for (let gameId of allGames) {
    let game = await getGameInfo(gameId, true);

    if (game && (!gameType || game.type == gameType) && game.status == "Open") {
      games.push(game);
    }
  }

  return games;
}

async function getOpenPublicGames(gameType) {
  var allGames = await client.smembersAsync("games");
  var games = [];

  for (let gameId of allGames) {
    let game = await getGameInfo(gameId, true);

    if (
      game &&
      (!gameType || game.type == gameType) &&
      game.status == "Open" &&
      !game.settings.private
    ) {
      games.push(game);
    }
  }

  return games;
}

async function getInProgressGames(gameType) {
  var allGames = await client.smembersAsync("games");
  var games = [];

  for (let gameId of allGames) {
    let game = await getGameInfo(gameId, true);

    if (
      game &&
      (!gameType || game.type == gameType) &&
      game.status == "In Progress"
    ) {
      games.push(game);
    }
  }

  return games;
}

async function getInProgressPublicGames(gameType) {
  var allGames = await client.smembersAsync("games");
  var games = [];

  for (let gameId of allGames) {
    let game = await getGameInfo(gameId, true);

    if (
      game &&
      (!gameType || game.type == gameType) &&
      game.status == "In Progress" &&
      !game.settings.private
    ) {
      games.push(game);
    }
  }

  return games;
}

async function getAllGames(gameType) {
  var allGames = await client.smembersAsync("games");
  var games = [];

  for (let gameId of allGames) {
    let game = await getGameInfo(gameId);

    if (game && (!gameType || game.type == gameType)) games.push(game);
  }

  return games;
}

async function getOpenGameCountsByLobby({ canSeePrivate } = {}) {
  const allGames = await client.smembersAsync("games");
  const counts = {};
  let hasOpen = false;
  let hasOpenUnranked = false;

  for (const gameId of allGames) {
    const status = await client.getAsync(`game:${gameId}:status`);
    if (status !== "Open") continue;

    const settings = JSON.parse(
      (await client.getAsync(`game:${gameId}:settings`)) || "{}"
    );
    if (!settings.setup) continue;
    if (!canSeePrivate && settings.private) continue;

    const lobby = await client.getAsync(`game:${gameId}:lobby`);
    counts[lobby] = (counts[lobby] || 0) + 1;
    hasOpen = true;
    if (!settings.ranked) hasOpenUnranked = true;
  }

  return { counts, hasOpen, hasOpenUnranked };
}

async function createGame(gameId, info) {
  for (let key in info) {
    let val = info[key];

    if (val == null) continue;

    if (typeof val == "object") val = JSON.stringify(val);

    await client.setAsync(`game:${gameId}:${key}`, val);
  }

  await client.setAsync(`game:${gameId}:spectatorCount`, 0);
  await client.setAsync(`game:${gameId}:gameState`, "Pregame");
  await client.setAsync(`game:${gameId}:winnersInfo`, "[]");

  await client.saddAsync("games", gameId);

  if (info.settings.scheduled) {
    await client.saddAsync("scheduledGames", gameId);
    await client.zaddAsync(
      `game:${gameId}:reservations`,
      Date.now(),
      info.hostId
    );
  }
}

// Check the previous seat and transfer the roster entry in one operation,
// including when different workers accept two simultaneous joins.
const claimSeat = `
  local previous = redis.call('get', KEYS[1])
  if previous == ARGV[2] then return 'same' end
  if previous then
    if redis.call('sismember', 'games', previous) == 1 and
       redis.call('get', 'game:' .. previous .. ':gameState') ~= 'Postgame' then
      return 'occupied'
    end
    redis.call('srem', 'game:' .. previous .. ':players', ARGV[1])
  end
  redis.call('sadd', KEYS[2], ARGV[1])
  redis.call('set', KEYS[1], ARGV[2])
  return {'claimed', previous or ''}
`;

async function removeGameBans(userId, gameId) {
  // Older workers wrote unscoped gameAuto bans. Never remove a new game's ban.
  const removed = await models.Ban.deleteMany({
    userId, type: "gameAuto", gameId: { $in: [gameId, null] },
  }).exec();
  return removed.deletedCount;
}

async function joinGame(userId, gameId, ranked, competitive) {
  const result = await client.evalAsync(
    claimSeat, 2, `user:${userId}:game`, `game:${gameId}:players`, userId, gameId
  );
  if (result === "occupied") return false;
  if (result === "same") return { previousGameId: null };
  const previousGameId = result[1];

  try {
    if (ranked || competitive) {
      await models.Ban.create({
        id: shortid.generate(),
        userId,
        gameId,
        modId: null,
        expires: 0,
        permissions: [
          "createThread",
          "postReply",
          "editPost",
          "publicChat",
          "privateChat",
        ],
        type: "gameAuto",
        auto: true,
      });
    }
    if (previousGameId) await removeGameBans(userId, previousGameId);
    await cacheUserPermissions(userId);
    // A manual leave can run on the worker while the ban is being saved.
    if ((await inGame(userId)) !== gameId) {
      await removeGameBans(userId, gameId);
      await cacheUserPermissions(userId);
      return false;
    }
    return { previousGameId };
  } catch (error) {
    await leaveGame(userId, gameId, previousGameId);
    throw error;
  }
}

async function leaveGame(userId, expectedGameId, restorePostgameId) {
  const membershipKey = `user:${userId}:game`;
  const gameId = expectedGameId ?? (await client.getAsync(membershipKey));
  if (gameId) {
    const removed = await client.evalAsync(
      `if redis.call('get', KEYS[1]) ~= ARGV[1] then return 0 end
       redis.call('del', KEYS[1])
       redis.call('srem', KEYS[2], ARGV[2])
       if ARGV[3] ~= '' and redis.call('sismember', 'games', ARGV[3]) == 1 and
          redis.call('get', 'game:' .. ARGV[3] .. ':gameState') == 'Postgame' then
         redis.call('set', KEYS[1], ARGV[3])
         redis.call('sadd', 'game:' .. ARGV[3] .. ':players', ARGV[2])
       end
       return 1`,
      2, membershipKey, `game:${gameId}:players`, gameId, userId, restorePostgameId || ""
    );
    if (!removed) return;
    await removeGameBans(userId, gameId);
    await cacheUserPermissions(userId);
  }
}

async function reserveGame(userId, gameId) {
  var game = await getGameInfo(gameId);

  if (!game || !game.settings.scheduled) return;

  var key = `game:${gameId}:reservations`;
  var numReservations = await client.zcardAsync(key);
  await client.zaddAsync(key, Date.now(), userId);

  return numReservations < game.settings.total;
}

async function unreserveGame(userId, gameId) {
  if (!(await gameExists(gameId))) return;

  await client.zremAsync(`game:${gameId}:reservations`, userId);
}

async function deleteGame(gameId, game) {
  if (!(await gameExists(gameId))) return;

  game = game || (await getGameInfo(gameId, true));

  for (let playerId of game.players) {
    await leaveGame(playerId, gameId);
  }

  if (game.settings.scheduled) {
    await client.sremAsync("scheduledGames", gameId);

    if ((await client.getAsync(`user:${game.hostId}:scheduled`)) == game.id)
      await client.delAsync(`user:${game.hostId}:scheduled`);
  }

  await client.sremAsync("games", gameId);
  await client.delAsync(`game:${gameId}:id`);
  await client.delAsync(`game:${gameId}:type`);
  await client.delAsync(`game:${gameId}:port`);
  await client.delAsync(`game:${gameId}:status`);
  await client.delAsync(`game:${gameId}:hostId`);
  await client.delAsync(`game:${gameId}:lobby`);
  await client.delAsync(`game:${gameId}:spectatorCount`);
  await client.delAsync(`game:${gameId}:gameState`);
  await client.delAsync(`game:${gameId}:winnersInfo`);
  await client.delAsync(`game:${gameId}:lobbyName`);
  await client.delAsync(`game:${gameId}:players`);
  await client.delAsync(`game:${gameId}:dead`);
  await client.delAsync(`game:${gameId}:settings`);
  await client.delAsync(`game:${gameId}:createTime`);
  await client.delAsync(`game:${gameId}:startTime`);
  await client.delAsync(`game:${gameId}:webhookPublished`);
}

async function breakGame(gameId) {
  const game = await getGameInfo(gameId, true);
  // The player set or game index may already have been removed by cleanup.
  // Recover accounts using their own membership pointers, even for a missing game.
  let cursor = "0";
  do {
    const reply = await client.scanAsync(
      cursor, "MATCH", "user:*:game", "COUNT", 100
    );
    cursor = reply[0];
    for (const key of reply[1]) {
      if ((await client.getAsync(key)) === gameId) {
        await leaveGame(key.slice(5, -5), gameId);
      }
    }
  } while (cursor !== "0");

  if (!game) return;
  await deleteGame(gameId);

  var setup = await models.Setup.findOne({ id: game.settings.setup });

  if (!setup) return;

  var setupId = setup._id;
  var users = [];

  for (let userId of game.players) {
    let user = await models.User.findOne({ id: userId }).select("_id");

    if (user) users.push(user._id);
  }

  const brokenGame = new models.Game({
    id: game.id,
    type: game.type,
    setup: setupId,
    users: users,
    startTime: game.startTime,
    endTime: Date.now(),
    lobbyName: game.settings.lobbyName,
    ranked: game.settings.ranked,
    competitive: game.settings.competitive,
    private: game.settings.private,
    guests: game.settings.guests,
    spectating: game.settings.spectating,
    readyCheck: game.settings.readyCheck,
    noVeg: game.settings.noVeg,
    stateLengths: game.settings.stateLengths,
    gameTypeOptions: JSON.stringify(game.settings.gameTypeOptions),
    broken: true,
  });
  await brokenGame.save();
}

async function setSpectatorCount(gameId, spectatorCount) {
  await client.setAsync(`game:${gameId}:spectatorCount`, spectatorCount);
}

async function setGameState(gameId, gameState, hasGameRestrictions = true) {
  await client.setAsync(`game:${gameId}:gameState`, gameState);
  if (gameState === "Postgame" && hasGameRestrictions) {
    const users = await client.smembersAsync(`game:${gameId}:players`);
    // Invalidate the cached permissions together. Avoid rebuilding every
    // player's full permission list before announcing the winners.
    if (users.length && (await removeGameBans({ $in: users }, gameId))) {
      await client.delAsync(users.flatMap(id => [
        `user:${id}:perms`, `user:${id}:permissionRefresh`,
      ]));
    }
  }
}

async function getGameState(gameId) {
  return await client.getAsync(`game:${gameId}:gameState`);
}

async function setWinnersInfo(gameId, winnersInfo) {
  await client.setAsync(
    `game:${gameId}:winnersInfo`,
    JSON.stringify(winnersInfo)
  );
}

async function gameWebhookPublished(gameId) {
  await client.setAsync(`game:${gameId}:webhookPublished`, "1");
}

async function registerGameServer(port) {
  await client.saddAsync("gameServers", port);
}

async function removeGameServer(port) {
  await client.sremAsync("gameServers", port);
}

async function getNextGameServerPort() {
  var ports = await client.smembersAsync("gameServers");
  var index = await client.incrAsync("gameServerIndex");

  index = Math.abs(index % ports.length);

  if (isNaN(index) || index === undefined || index === null) {
    index = 0;
  }

  return Number(ports[index]);
}

async function getAllGameServerPorts() {
  var ports = await client.smembersAsync("gameServers");
  return ports.map((port) => Number(port));
}

async function getOnlineUsers(limit) {
  var limit = limit || Infinity;
  var users = await client.zrangebyscoreAsync(
    "onlineUsers",
    Date.now() - constants.userOnlineTTL,
    Infinity
  );
  return users.slice(0, limit);
}

async function getOnlineUsersInfo(limit) {
  var userIds = await getOnlineUsers(limit);
  var users = [];

  for (let userId of userIds) {
    let user = await getBasicUserInfo(userId);

    if (user != null) users.push(user);
  }

  return users;
}

async function updateUserOnline(userId) {
  await client.zaddAsync("onlineUsers", Date.now(), userId);
  await client.setAsync(`user:${userId}:info:status`, "online");
  client.expire(`user:${userId}:info:status`, constants.userOnlineTTL / 1000);
}

async function setUserOffline(userId) {
  await client.zremAsync("onlineUsers", userId);
}

async function removeStaleUsers() {
  await client.zremrangebyscoreAsync(
    "onlineUsers",
    0,
    Date.now() - constants.userOnlineTTL
  );
}

async function getAllLastActive() {
  var dates = {};
  var users = await client.zrangeAsync("onlineUsers", 0, -1);

  for (let user of users)
    dates[user] = await client.zscoreAsync("onlineUsers", user);

  return dates;
}

async function cacheUserPermissions(userId) {
  const permKey = `user:${userId}:perms`;
  const rankKey = `user:${userId}:rank`;
  // An older Mongo read must not overwrite a newer seat's permissions or
  // repopulate a cache invalidated when the game ended.
  const refreshKey = `user:${userId}:permissionRefresh`;
  const refreshId = shortid.generate();
  await client.setAsync(refreshKey, refreshId, "EX", 60);

  var user = await models.User.findOne({ id: userId, deleted: false }).select(
    "rank permissions"
  );

  if (!user) return { perms: {}, rank: 0, noUser: true };

  user = user.toJSON();

  var inGroups = await models.InGroup.find({ user: user._id }).populate(
    "group",
    "rank permissions"
  );
  var groups = inGroups.map((inGroup) => inGroup.toJSON().group);

  var bans = await models.Ban.find({
    userId: userId,
    $or: [{ expires: 0 }, { expires: { $gt: Date.now() } }],
  }).select("permissions");

  var perms = {};
  var maxRank = user.rank || 0;

  for (let perm of constants.defaultPerms) perms[perm] = true;

  for (let perm of user.permissions) perms[perm] = true;

  for (let group of groups) {
    for (let perm of group.permissions) perms[perm] = true;

    if (group.rank > maxRank) maxRank = group.rank;
  }

  for (let ban of bans) for (let perm of ban.permissions) delete perms[perm];

  await client.evalAsync(
    `if redis.call('get', KEYS[1]) ~= ARGV[1] then return 0 end
     redis.call('setex', KEYS[2], 3600, ARGV[2])
     redis.call('setex', KEYS[3], 3600, ARGV[3])
     redis.call('del', KEYS[1])
     return 1`,
    3, refreshKey, permKey, rankKey, refreshId, JSON.stringify(perms), maxRank
  );

  return { perms, rank: maxRank };
}

async function getUserPermissions(userId) {
  const permKey = `user:${userId}:perms`;
  const rankKey = `user:${userId}:rank`;
  const [perms, rank] = await client.mgetAsync([permKey, rankKey]);
  if (perms == null || rank == null) return cacheUserPermissions(userId);
  client.expire(permKey, 3600);
  client.expire(rankKey, 3600);
  return { perms: JSON.parse(perms), rank: Number(rank) };
}

async function getUserRank(userId) {
  var perms = await getUserPermissions(userId);
  return !perms.noUser ? perms.rank : null;
}

async function hasPermissions(userId, perms, rank) {
  if (!userId) return false;

  const permInfo = await getUserPermissions(userId);

  if (permInfo.rank < rank) return false;

  for (let perm of perms)
    if (perm != null && permInfo.perms[perm] == null) return false;

  return true;
}

async function hasPermission(userId, perm, rank) {
  return await hasPermissions(userId, [perm], rank);
}

const LOBBY_WALL_LOCK_KEY = "site:lobbyWallLocked";

async function getLobbyWallLocked() {
  const value = await client.getAsync(LOBBY_WALL_LOCK_KEY);
  return value === "1";
}

async function setLobbyWallLocked(locked) {
  if (locked) await client.setAsync(LOBBY_WALL_LOCK_KEY, "1");
  else await client.delAsync(LOBBY_WALL_LOCK_KEY);
}

async function clearPermissionCache() {
  var keys = await client.keysAsync("user:*:perms");

  for (let key of keys) await client.delAsync(key);
}

async function rateLimit(userId, type) {
  var key = `user:${userId}:rateLimit:${type}`;
  var exists = await client.existsAsync(key);

  if (!exists) {
    await client.setAsync(key, 1);
    await client.pexpireAsync(key, constants.rateLimits[type] || 0);
  }

  return !exists;
}

async function cacheDeletedVanityUrl(vanityUrl, userId) {
  const key = `deletedVanityUrl:${vanityUrl}`;
  await client.setAsync(key, userId);
  // Keep the mapping for 7 days to give users time to update bookmarks/links
  await client.expireAsync(key, 604800);
}

async function getDeletedVanityUrlUserId(vanityUrl) {
  const key = `deletedVanityUrl:${vanityUrl}`;
  return await client.getAsync(key);
}

module.exports = {
  client,
  getUserDbId,
  cacheSetups,
  getFavSetups,
  getFavSetupsHashtable,
  updateFavSetup,
  userCached,
  invalidateCachedUser,
  invalidateAllCachedUsers,
  deleteKeysByPattern,
  cacheUserInfo,
  deleteUserInfo,
  getUserInfo,
  getUserInfoBulk,
  getBasicUserInfo,
  getUserCustomEmotes,
  userInDonorGroup,
  getUserName,
  getUserStatus,
  getBlockedUsers,
  getUserSettings,
  getUserItemsOwned,
  createAuthToken,
  authenticateToken,
  getAuthTokenEvidence,
  getLeaderBoardStat,
  getFeaturedSetup,
  getCompRoundInfo,
  invalidateCompRoundCache,
  markCompetitiveResultPending,
  clearCompetitiveResultPending,
  hasPendingCompetitiveResults,
  gameExists,
  inGame,
  getActiveGameId,
  hostingScheduled,
  getCreatingGame,
  getSetCreatingGame,
  unsetCreatingGame,
  claimRehost,
  getRehost,
  finishRehost,
  releaseRehost,
  setHostingScheduled,
  clearHostingScheduled,
  getGameConnectionInfo,
  getGameInfo,
  setPlayerDead,
  getDeadPlayers,
  getPlayerGameInfo,
  getGamePort,
  getGameType,
  getGameReservations,
  setGameStatus,
  setGameHost,
  setGameSetup,
  setGameTypeOptions,
  getOpenGames,
  getOpenPublicGames,
  getInProgressGames,
  getInProgressPublicGames,
  getAllGames,
  getOpenGameCountsByLobby,
  createGame,
  joinGame,
  leaveGame,
  reserveGame,
  unreserveGame,
  deleteGame,
  breakGame,
  setSpectatorCount,
  setGameState,
  getGameState,
  setWinnersInfo,
  gameWebhookPublished,
  registerGameServer,
  removeGameServer,
  getNextGameServerPort,
  getAllGameServerPorts,
  getOnlineUsers,
  getOnlineUsersInfo,
  updateUserOnline,
  setUserOffline,
  removeStaleUsers,
  getAllLastActive,
  cacheUserPermissions,
  getUserPermissions,
  getUserRank,
  hasPermissions,
  hasPermission,
  clearPermissionCache,
  getLobbyWallLocked,
  setLobbyWallLocked,
  rateLimit,
  cacheDeletedVanityUrl,
  getDeletedVanityUrlUserId,
};
