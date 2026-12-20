// Postgame "Rehost": carry the finished game's lobby settings into the new
// lobby, and tell everyone still in the old game where the new one is.
const models = require("../db/models");
const crypto = require("crypto");
const redis = require("./redis");
const { rehostLobbyNameIsCustom } = require("./lobbyName");

// Body fields of POST /api/game/host that describe the lobby. Everything here
// is taken from the old game when a participant rehosts it. Not carried:
//  - scheduled: a rehost starts a lobby now; an old start time is in the past.
//  - rehost: always the id being rehosted.
//  - gameType: must match the request (a rehost never changes the game type).
const CARRIED_FIELDS = [
  "setup",
  "lobby",
  "lobbyName",
  "private",
  "guests",
  "ranked",
  "competitive",
  "spectating",
  "readyCheck",
  "noVeg",
  "stateLengths",
  "anonymousGame",
  "anonymousDeckId",
  // + every key of the game type's getGameTypeOptions() (e.g. Mafia:
  //   extendLength, pregameWaitLength, advancedHosting; Jotto: wordLength...)
];

function parseJSON(value, fallback) {
  if (value == null) return fallback;
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch (e) {
    return fallback;
  }
}

/**
 * Pure: turns a game's stored settings into the /api/game/host body that
 * recreates it. `source` = { setupId, lobby, lobbyName, lobbyNameCustom,
 * hostNames, private, guests, ranked, competitive, originalRanked,
 * originalCompetitive, spectating, readyCheck, noVeg, stateLengths (ms),
 * anonymousGame, anonymousDeck ([{id}] or ids), gameTypeOptions (obj|JSON) }.
 *
 * Ranked and competitive are taken as the host set them: someone leaving makes
 * the game itself unranked, but the rehost is the lobby the host made. A
 * default lobby name is left out so the new lobby gets the rehoster's default.
 */
function buildRehostBody(source) {
  const gameTypeOptions = parseJSON(source.gameTypeOptions, {}) || {};
  const stateLengths = {};
  for (const [stateName, ms] of Object.entries(source.stateLengths || {})) {
    // /host takes minutes and converts back to ms
    if (Number.isFinite(Number(ms))) stateLengths[stateName] = Number(ms) / 60000;
  }
  const deckIds = (source.anonymousDeck || [])
    .map((deck) => (deck && typeof deck === "object" ? deck.id : deck))
    .filter(Boolean)
    .map(String);
  const anonymousGame = Boolean(source.anonymousGame) && deckIds.length > 0;

  return {
    ...gameTypeOptions,
    setup: source.setupId,
    lobby: source.lobby,
    lobbyName: rehostLobbyNameIsCustom(source) ? source.lobbyName : undefined,
    private: Boolean(source.private),
    guests: Boolean(source.guests),
    ranked: Boolean(source.originalRanked ?? source.ranked),
    competitive: Boolean(source.originalCompetitive ?? source.competitive),
    spectating: Boolean(source.spectating),
    readyCheck: Boolean(source.readyCheck),
    noVeg: Boolean(source.noVeg),
    stateLengths,
    anonymousGame,
    anonymousDeckId: anonymousGame ? deckIds.join(",") : undefined,
  };
}

/**
 * Settings of game `rehostId`, if `userId` took part in it (host, player or,
 * once finished, any recorded user). Prefers the live game (still in postgame
 * in redis); falls back to the saved game record. Returns
 * { gameType, body, hostId } or null.
 */
async function getRehostSource(rehostId, userId) {
  if (!rehostId || !userId) return null;

  const live = await redis.getGameInfo(rehostId, true);
  const record = await models.Game.findOne({ id: rehostId, broken: { $ne: true } })
    .select(
      "type lobby lobbyName lobbyNameCustom setup users private guests ranked competitive originalRanked originalCompetitive spectating readyCheck noVeg stateLengths gameTypeOptions anonymousGame anonymousDeck"
    )
    .populate("setup", "id")
    .populate("users", "id name")
    .lean();

  const user = record
    ? await models.User.findOne({ id: userId }).select("_id").lean()
    : null;
  const inRecord = Boolean(
    record &&
      user &&
      (record.users || []).some(
        (u) => u && String(u._id || u) === String(user._id)
      )
  );
  const inLive = Boolean(
    live && (live.hostId === userId || (live.players || []).includes(userId))
  );
  if (!inRecord && !inLive) return null;

  if (live && live.settings && live.settings.setup) {
    const s = live.settings;
    let hostNames = [];
    if (typeof s.lobbyNameCustom !== "boolean" && live.hostId) {
      const host = await models.User.findOne({ id: live.hostId }).select("name").lean();
      if (host) hostNames = [host.name];
    }
    return {
      gameType: live.type,
      hostId: live.hostId,
      body: buildRehostBody({ ...s, setupId: s.setup, lobby: live.lobby, hostNames }),
    };
  }
  if (record && record.setup) {
    return {
      gameType: record.type,
      hostId: null,
      body: buildRehostBody({
        ...record,
        setupId: record.setup.id,
        hostNames: (record.users || []).map((u) => u && u.name),
      }),
    };
  }
  return null;
}

/**
 * The part of a setup the client needs to draw it (name + role icons) in the
 * rehost invite. Same fields the lobby list sends for a setup.
 */
function setupSummary(setup) {
  if (!setup) return null;

  const pick = ({ id, name, gameType, roles, closed, unique, uniqueWithoutModifier, separateConversionPhases, count, total, useRoleGroups, roleGroupSizes }) => ({
    id,
    name,
    gameType,
    roles,
    closed,
    unique,
    uniqueWithoutModifier,
    separateConversionPhases: separateConversionPhases === true,
    count,
    total,
    useRoleGroups,
    roleGroupSizes,
  });

  return pick(typeof setup.toJSON === "function" ? setup.toJSON() : setup);
}


// Outlives the slowest game creation, so a live claim never expires early.
const CLAIM_TTL_SECONDS = Math.max(
  30,
  Math.ceil(Number(process.env.GAME_CREATION_TIMEOUT || 0) / 1000) + 15
);

/**
 * First click wins. Decides what a POST /host with `rehost: rehostId` does:
 *  - { token }   this request created the claim and must host the new lobby,
 *                then call finishRehost (or releaseRehost if it fails).
 *  - { gameId }  the game was already rehosted: send the user to that lobby.
 *  - { busy }    another request is still creating it and didn't finish in
 *                time.
 *  - {}          nothing to join and this user may not create it.
 * Only `canCreate` callers (participants of the old game) can claim. While a
 * claim is pending, others wait for it so concurrent clicks all land in the
 * same lobby; if the claimant fails and releases, the next waiter claims.
 */
async function claimRehost(
  rehostId,
  { canCreate, timeoutMs = 10000, pollMs = 150 } = {}
) {
  const token = crypto.randomBytes(8).toString("hex");
  const deadline = Date.now() + timeoutMs;

  while (true) {
    if (canCreate && (await redis.claimRehost(rehostId, token, CLAIM_TTL_SECONDS)))
      return { token };

    const value = await redis.getRehost(rehostId);
    if (value && !value.startsWith("pending:")) return { gameId: value };
    if (!value && !canCreate) return {};
    if (Date.now() >= deadline) return { busy: true };

    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

module.exports = {
  CARRIED_FIELDS,
  buildRehostBody,
  getRehostSource,
  setupSummary,
  claimRehost,
};
