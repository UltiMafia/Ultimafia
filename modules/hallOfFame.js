const models = require("../db/models");
const redis = require("./redis");
const roleData = require("../data/roles");
const {
  isCountableScrapbookRole,
  getTotalObtainableStamps,
} = require("../shared/scrapbook");
const skillRating = require("./skillRating");
const { MIN_RATED_GAMES } = skillRating;

const TOTAL_OBTAINABLE_STAMPS = getTotalObtainableStamps(roleData);

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
const DEFAULT_MIN_GAMES = 50;
const SUPPORTED_TIME_RANGES = ["all"];
const SUPPORTED_CATEGORIES = ["skillRating", "loot"];
const SUPPORTED_SORT_DIRECTIONS = ["asc", "desc"];
const SUPPORTED_SORT_KEYS = [
  "username",
  "fortune",
  "prestige",
  "trophyScore",
  "winRate",
  "wins",
  "losses",
  "totalGames",
  "kudos",
  "karma",
  "achievementScore",
  "achievementsCount",
  "scrapbookCompletion",
  "scrapbookCount",
  "skillRating",
  "skillMu",
  "skillSigma",
  "skillGamesPlayed",
  "skillTier",
];

// Ordinal used to sort the Tier column; unranked/redacted rows fall to the bottom.
const TIER_ORDER = {
  Master: 6,
  Diamond: 5,
  Platinum: 4,
  Gold: 3,
  Silver: 2,
  Bronze: 1,
};

const TROPHY_TYPE_WEIGHTS = {
  crown: 3,
  bronze: 5,
  silver: 8,
  gold: 12,
  umlivebronze: 5,
  umlivesilver: 8,
  umlivegold: 12,
};

const CATEGORY_DEFINITIONS = {
  skillRating: {
    metricKey: "skillRating",
    metricLabel: "Skill Rating",
    minGamesRequired: false,
    tieBreakers: ["winRate", "prestige", "fortune", "wins"],
  },
  loot: {
    metricKey: "trophyScore",
    metricLabel: "Trophy Score",
    minGamesRequired: false,
    tieBreakers: [
      "kudos",
      "karma",
      "achievementScore",
      "scrapbookCompletion",
      "wins",
    ],
  },
};

function clampInt(value, fallback, min, max) {
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

function clampNumber(value, fallback, min, max) {
  const parsed = Number(value);
  if (Number.isNaN(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

function getMafiaAllStats(stats) {
  return stats?.Mafia?.all || null;
}

function getWinsLosses(stats) {
  const mafiaStats = getMafiaAllStats(stats);
  const wins = Number(mafiaStats?.wins?.count || 0);
  const total = Number(mafiaStats?.wins?.total || 0);
  const losses = Math.max(total - wins, 0);
  return {
    wins,
    losses,
    totalGames: total,
  };
}

function safeRatio(numerator, denominator) {
  if (!denominator) return 0;
  return numerator / denominator;
}

function roundMetric(value, digits = 2) {
  return Number(value.toFixed(digits));
}

function getTrophyWeight(type) {
  return TROPHY_TYPE_WEIGHTS[type] || TROPHY_TYPE_WEIGHTS.silver;
}

function compareValues(a, b, key, sortDirection = "desc") {
  const aValue = key === "skillTier" ? TIER_ORDER[a[key]] ?? 0 : a[key] ?? 0;
  const bValue = key === "skillTier" ? TIER_ORDER[b[key]] ?? 0 : b[key] ?? 0;
  if (bValue !== aValue) {
    const directionMultiplier = sortDirection === "asc" ? 1 : -1;
    return (aValue - bValue) * directionMultiplier;
  }
  return 0;
}

function compareRows(a, b, category, sortBy, sortDirection) {
  const definition = CATEGORY_DEFINITIONS[category] || CATEGORY_DEFINITIONS.skillRating;
  const keys = [sortBy, ...(definition.tieBreakers || []), "username"];

  for (const key of keys) {
    if (!key) continue;
    if (key === "username") {
      const nameCompare = String(a.username || "").localeCompare(
        String(b.username || "")
      );
      if (nameCompare !== 0) {
        return key === sortBy && sortDirection === "desc" ? -nameCompare : nameCompare;
      }
      continue;
    }

    const compare = compareValues(
      a,
      b,
      key,
      key === sortBy ? sortDirection : "desc"
    );
    if (compare !== 0) return compare;
  }

  return String(a.userId || "").localeCompare(String(b.userId || ""));
}

async function getVanityUrlMap(userIds) {
  if (!userIds.length) return {};
  const vanityUrls = await models.VanityUrl.find({
    userId: { $in: userIds },
  })
    .select("userId url -_id")
    .lean();

  const vanityUrlMap = {};
  for (const vanityUrl of vanityUrls) {
    vanityUrlMap[vanityUrl.userId] = vanityUrl.url;
  }

  return vanityUrlMap;
}

async function getTrophyDataByUser(userIds) {
  if (!userIds.length) return {};
  const trophies = await models.Trophy.find({
    ownerId: { $in: userIds },
    revoked: false,
  })
    .select("id name ownerId type createdAt -_id")
    .sort({ createdAt: 1 })
    .lean();

  const trophyDataByUser = {};
  for (const trophy of trophies) {
    if (!trophyDataByUser[trophy.ownerId]) {
      trophyDataByUser[trophy.ownerId] = {
        trophies: [],
        trophyScore: 0,
      };
    }
    trophyDataByUser[trophy.ownerId].trophies.push(trophy);
    trophyDataByUser[trophy.ownerId].trophyScore += getTrophyWeight(trophy.type);
  }

  return trophyDataByUser;
}

async function getScrapbookDataByUser(userIds) {
  if (!userIds.length) {
    return { scrapbookDataByUser: {}, scrapbookTotal: TOTAL_OBTAINABLE_STAMPS };
  }

  const stampGroups = await models.Stamp.aggregate([
    {
      $match: {
        userId: { $in: userIds },
        hidden: { $ne: true },
      },
    },
    {
      $group: {
        _id: {
          userId: "$userId",
          gameType: "$gameType",
          role: "$role",
        },
        count: { $sum: 1 },
      },
    },
  ]);

  const scrapbookDataByUser = {};

  for (const group of stampGroups) {
    const { userId, gameType, role } = group._id;
    if (!isCountableScrapbookRole(roleData, gameType, role)) continue;

    if (!scrapbookDataByUser[userId]) {
      scrapbookDataByUser[userId] = { scrapbookCount: 0 };
    }

    scrapbookDataByUser[userId].scrapbookCount += 1;
  }

  return {
    scrapbookDataByUser,
    scrapbookTotal: TOTAL_OBTAINABLE_STAMPS,
  };
}

async function buildRows() {
  const users = await models.User.find({
    deleted: false,
    playedGame: true,
  })
    .select(
      "id name avatar stats winRate kudos karma points championshipPoints achievementCount achievements settings skillRating"
    )
    .lean();

  const userIds = users.map((user) => user.id);
  const [vanityUrlMap, trophyDataByUser, scrapbookData] = await Promise.all([
    getVanityUrlMap(userIds),
    getTrophyDataByUser(userIds),
    getScrapbookDataByUser(userIds),
  ]);

  const { scrapbookDataByUser, scrapbookTotal } = scrapbookData;

  // Effective (inactivity-decayed) standings, shared with the profile route so
  // the leaderboard and profile always agree on rank and tier.
  const now = Date.now();
  const standings = skillRating.computeStandings(users, now);
  const standingByUserId = new Map(
    standings.map((standing) => [standing.userId, standing])
  );

  const rows = users.map((user) => {
    const winsLosses = getWinsLosses(user.stats);
    const trophyData = trophyDataByUser[user.id] || {
      trophies: [],
      trophyScore: 0,
    };
    const scrapbookInfo = scrapbookDataByUser[user.id] || {
      scrapbookCount: 0,
    };

    const effective = skillRating.getEffectiveSkillRating(
      user.skillRating || {},
      now
    );
    const mu = effective.mu;
    const sigma = effective.sigma;
    const gamesPlayed = effective.gamesPlayed;
    const conservativeRank = effective.conservativeRank;
    const standing = standingByUserId.get(user.id);
    const isRated = Boolean(standing);
    const tier = isRated ? standing.tier : "Unranked";

    return {
      userId: user.id,
      username: user.name,
      avatar: Boolean(user.avatar),
      vanityUrl: vanityUrlMap[user.id] || "",
      trophies: trophyData.trophies,
      trophyScore: trophyData.trophyScore,
      wins: winsLosses.wins,
      losses: winsLosses.losses,
      totalGames: winsLosses.totalGames,
      winRate: roundMetric(user.winRate || safeRatio(winsLosses.wins, winsLosses.totalGames), 4),
      kudos: Number(user.kudos || 0),
      karma: Number(user.karma || 0),
      fortune: Number(user.points || 0),
      prestige: Number(user.championshipPoints || 0),
      achievementsCount: Number(user.achievementCount || 0),
      achievementScore: Number(user.achievementCount || 0),
      scrapbookCount: scrapbookInfo.scrapbookCount,
      scrapbookCompletion: scrapbookTotal
        ? roundMetric((scrapbookInfo.scrapbookCount / scrapbookTotal) * 100, 2)
        : 0,
      privacy: {
        hideStatistics: Boolean(user.settings?.hideStatistics),
        hideKarma: Boolean(user.settings?.hideKarma),
      },
      // null rather than 0: 0 is a legitimate conservative rank (a default-rated
      // player sits at exactly 25 - 3 * (25/3)), so it cannot double as "no rating".
      skillRating: isRated ? roundMetric(conservativeRank, 4) : null,
      skillMu: isRated ? roundMetric(mu, 4) : null,
      skillSigma: isRated ? roundMetric(sigma, 4) : null,
      skillTier: tier,
      skillRank: standing ? standing.rank : null,
      skillGamesPlayed: gamesPlayed,
    };
  });

  return {
    rows,
    scrapbookTotal,
  };
}

function applyCategoryRules(rows, category, minGames) {
  let filtered = rows;

  if (CATEGORY_DEFINITIONS[category].minGamesRequired) {
    filtered = filtered.filter((row) => row.totalGames >= minGames);
  }

  if (category === "skillRating") {
    // A player who hides their statistics is opting out of having their rating
    // displayed, so they are not listed on the rating leaderboard at all. Other
    // categories keep the row and redact the hidden fields in buildResponseRows.
    filtered = filtered.filter(
      (row) => row.skillGamesPlayed >= MIN_RATED_GAMES && !row.privacy.hideStatistics
    );
  }

  return filtered;
}

function assignRanks(rows, category, sortBy, sortDirection) {
  const sortedRows = [...rows].sort((a, b) =>
    compareRows(a, b, category, sortBy, sortDirection)
  );
  return sortedRows.map((row, index) => ({
    ...row,
    position: index + 1,
    // The rating board uses the shared standings rank (including its tie
    // policy and hidden-statistics population) so a profile and the default
    // leaderboard always show the same rank. Pagination slices by list
    // position; it never renumbers ranks. Other categories keep their sort
    // position as rank.
    rank:
      category === "skillRating" && row.skillRank != null
        ? row.skillRank
        : index + 1,
  }));
}

function buildResponseRows(rows) {
  return rows.map((row) => {
    // `privacy` was previously computed and then dropped, so hideStatistics /
    // hideKarma had no effect on the leaderboard at all. Ranks are still assigned
    // from the true values; only the displayed figures are withheld.
    const hideStats = row.privacy.hideStatistics;
    const hideKarma = row.privacy.hideKarma;

    return {
      userId: row.userId,
      username: row.username,
      avatar: row.avatar,
      vanityUrl: row.vanityUrl,
      rank: row.rank,
      position: row.position ?? row.rank,
      trophies: row.trophies,
      trophyScore: row.trophyScore,
      wins: hideStats ? null : row.wins,
      losses: hideStats ? null : row.losses,
      totalGames: hideStats ? null : row.totalGames,
      winRate: hideStats ? null : row.winRate,
      kudos: row.kudos,
      karma: hideKarma ? null : row.karma,
      fortune: row.fortune,
      prestige: row.prestige,
      achievementsCount: row.achievementsCount,
      achievementScore: row.achievementScore,
      scrapbookCount: row.scrapbookCount,
      scrapbookCompletion: row.scrapbookCompletion,
      skillRating: hideStats ? null : row.skillRating,
      skillMu: hideStats ? null : row.skillMu,
      skillSigma: hideStats ? null : row.skillSigma,
      skillTier: hideStats ? null : row.skillTier,
      skillGamesPlayed: hideStats ? null : row.skillGamesPlayed,
      privacy: { hideStatistics: hideStats, hideKarma },
    };
  });
}

async function getLeaderboard({
  category = "skillRating",
  page = 1,
  pageSize = DEFAULT_PAGE_SIZE,
  minGames = DEFAULT_MIN_GAMES,
  timeRange = "all",
  sortBy = null,
  sortDirection = "desc",
  userId = null,
}) {
  if (!SUPPORTED_CATEGORIES.includes(category)) {
    throw new Error("Unsupported Hall of Fame category.");
  }

  if (!SUPPORTED_TIME_RANGES.includes(timeRange)) {
    throw new Error("Unsupported Hall of Fame time range.");
  }

  const safePage = clampInt(page, 1, 1, 1000);
  const safePageSize = clampInt(pageSize, DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE);
  const safeMinGames = clampNumber(minGames, DEFAULT_MIN_GAMES, 0, 10000);
  const defaultSortBy = CATEGORY_DEFINITIONS[category].metricKey;
  const safeSortBy = SUPPORTED_SORT_KEYS.includes(sortBy) ? sortBy : defaultSortBy;
  const safeSortDirection = SUPPORTED_SORT_DIRECTIONS.includes(sortDirection)
    ? sortDirection
    : "desc";

  const cacheKey = [
    "hof",
    // Bump when the shape or filtering of a row changes, so a deploy does not
    // serve pre-change pages out of the 5 minute cache.
    "v4",
    category,
    timeRange,
    safeMinGames,
    safeSortBy,
    safeSortDirection,
    safePage,
    safePageSize,
  ].join(":");

  const cached = await redis.client.getAsync(cacheKey);
  if (cached) {
    const parsed = JSON.parse(cached);
    if (userId) {
      parsed.myRank = parsed.rankByUserId?.[userId] || null;
      parsed.myPosition = parsed.positionByUserId?.[userId] || null;
    }
    delete parsed.rankByUserId;
    delete parsed.positionByUserId;
    return parsed;
  }

  const { rows, scrapbookTotal } = await buildRows();
  const filteredRows = applyCategoryRules(rows, category, safeMinGames);
  const rankedRows = assignRanks(filteredRows, category, safeSortBy, safeSortDirection);
  const total = rankedRows.length;
  const pages = Math.max(Math.ceil(total / safePageSize), 1);
  const pageStart = (safePage - 1) * safePageSize;
  const pageRows = rankedRows.slice(pageStart, pageStart + safePageSize);

  const rankByUserId = {};
  const positionByUserId = {};
  for (const row of rankedRows) {
    rankByUserId[row.userId] = row.rank;
    positionByUserId[row.userId] = row.position;
  }

  const response = {
    category,
    metric: CATEGORY_DEFINITIONS[category].metricKey,
    metricLabel: CATEGORY_DEFINITIONS[category].metricLabel,
    users: buildResponseRows(pageRows),
    total,
    page: safePage,
    pages,
    pageSize: safePageSize,
    filters: {
      timeRange,
      minGames: safeMinGames,
      minRatedGames: MIN_RATED_GAMES,
    },
    sort: {
      sortBy: safeSortBy,
      sortDirection: safeSortDirection,
      defaultSortBy,
    },
    supportedFilters: {
      timeRanges: SUPPORTED_TIME_RANGES,
      categories: SUPPORTED_CATEGORIES,
      minGames: {
        enabled: true,
        default: DEFAULT_MIN_GAMES,
      },
      gameMode: {
        enabled: false,
      },
      setup: {
        enabled: false,
      },
    },
    supportedSorts: {
      sortKeys: SUPPORTED_SORT_KEYS,
      directions: SUPPORTED_SORT_DIRECTIONS,
    },
    categoryMeta: {
      requiresMinGames: CATEGORY_DEFINITIONS[category].minGamesRequired,
      scrapbookTotal,
      tieBreakers: CATEGORY_DEFINITIONS[category].tieBreakers,
    },
    myRank: userId ? rankByUserId[userId] || null : null,
    myPosition: userId ? positionByUserId[userId] || null : null,
    rankByUserId,
    positionByUserId,
  };

  await redis.client.setAsync(cacheKey, JSON.stringify(response));
  await redis.client.expire(cacheKey, 300);

  delete response.rankByUserId;
  delete response.positionByUserId;
  return response;
}

function invalidateCache() {
  redis.deleteKeysByPattern("hof:*");
}

module.exports = {
  CATEGORY_DEFINITIONS,
  DEFAULT_MIN_GAMES,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  SUPPORTED_CATEGORIES,
  SUPPORTED_TIME_RANGES,
  getLeaderboard,
  invalidateCache,
};
