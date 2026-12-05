require("dotenv").config();
const mongoose = require("mongoose");
const oHash = require("object-hash");
const models = require("../db/models");
const roleData = require("../data/roles");
const logger = require("../modules/logging")(".");

/**
 * Migration: retire "No Event", Bloodhound, and Lurker from Mafia setups.
 *
 * "No Event" was a blank event-pool entry. Each non-banished copy is converted
 * into NoEventChance, the percent of event slots that should be skipped:
 *
 *   chance = round(100 * noEventCopies / nonBanishedEventCopies)
 *
 * Only rolesets that contain a non-banished "No Event" are counted, so an
 * alternate roleset made entirely of real events does not dilute the chance.
 *
 * Every "No Event" key is then deleted, including modified keys such as
 * "No Event:Banished". Banished copies are removed and do not affect the
 * percentage.
 *
 * Bloodhound, Lurker, Debtor, and Prince are rewritten in the same pass. Each setup role key
 * is "Name" or "Name:Mod1/Mod2". A modifier is added only when it is missing,
 * and the modifier list is sorted alphabetically. Counts for keys that land
 * on the same string are added together.
 *
 *   Bloodhound -> Tracker:Binary
 *   Lurker     -> Scout:Binary
 *   Debtor     -> Manhunter:Desperate
 *   Prince     -> Politician
 *
 * Counts are the role-key weights already stored on the setup.
 *
 * A second pass rewrites the retired Secret Dictator role. The old role name
 * is kept in this file so existing rows can be renamed to Dictator:
 *
 *   Hitler -> Dictator
 *
 * That includes modified keys such as "Hitler:Banished", setup gameType
 * "Secret Hitler", stamps, finished games' role maps, setup-version stats,
 * favorites, and user stats. Chat text inside game history is left as stored.
 *
 * How to run
 * ----------
 * Uses the same MongoDB env vars as the app (see db/db.js):
 *   MONGO_URL  – host and port only, e.g. localhost:27017 or your Atlas/cluster host
 *   MONGO_DB   – database name, e.g. ultimafia
 *   MONGO_USER – MongoDB username (omit or leave empty only for local DBs with auth disabled)
 *   MONGO_PW   – MongoDB password
 *
 * Load env from your usual source (same as when you start the server), then:
 *
 *   # Preview changes only (no writes):
 *   DRY_RUN=true node migrations/role-migration.js
 *
 *   # Apply updates:
 *   node migrations/role-migration.js
 *
 * Example with inline env (production-style):
 *   MONGO_URL=your-host:27017 MONGO_DB=ultimafia MONGO_USER=... MONGO_PW=... node migrations/role-migration.js
 */

const DRY_RUN = process.env.DRY_RUN === "true" || process.env.DRY_RUN === "1";
const RETIRED_EVENT = "No Event";

function mongoConnectOptions() {
  const host = process.env.MONGO_URL || "localhost:27017";
  const dbName = process.env.MONGO_DB || "ultimafia";
  return {
    uri: `mongodb://${host}/${dbName}?authSource=admin`,
    options: {
      user: process.env.MONGO_USER,
      pass: process.env.MONGO_PW,
      useNewUrlParser: true,
      useUnifiedTopology: true,
    },
  };
}

const ROLE_REPLACEMENTS = {
  Bloodhound: { name: "Tracker", addModifier: "Binary" },
  Lurker: { name: "Scout", addModifier: "Binary" },
  Debtor: { name: "Manhunter", addModifier: "Desperate" },
  Prince: { name: "Politician" },
};

function isBanishedKey(key) {
  const mods = key.split(":")[1] || "";
  return mods.toLowerCase().includes("banished");
}

function splitRoleKey(key) {
  const colonIdx = key.indexOf(":");
  if (colonIdx === -1) {
    return { name: key, mods: [] };
  }
  const name = key.slice(0, colonIdx);
  const modPart = key.slice(colonIdx + 1);
  return { name, mods: modPart ? modPart.split("/") : [] };
}

function joinRoleKey(name, mods) {
  if (!mods.length) return name;
  return `${name}:${mods.join("/")}`;
}

function replaceRetiredRoleKey(key) {
  const { name, mods } = splitRoleKey(key);
  const replacement = ROLE_REPLACEMENTS[name];
  if (!replacement) {
    return { newKey: key, changed: false };
  }

  let newMods = mods;
  if (replacement.addModifier && !mods.includes(replacement.addModifier)) {
    newMods = mods
      .concat(replacement.addModifier)
      .sort((a, b) => a.localeCompare(b));
  }

  const newKey = joinRoleKey(replacement.name, newMods);
  return { newKey, changed: newKey !== key };
}

function isEventKey(key) {
  const name = key.split(":")[0];
  return roleData.Mafia[name] && roleData.Mafia[name].alignment === "Event";
}

function removeNoEventFromRoles(rolesJson) {
  const roles = JSON.parse(rolesJson);
  let changed = false;
  let noEvent = 0;
  let events = 0;
  const changes = [];

  const newRoles = roles.map((roleset) => {
    const next = {};
    let setNoEvent = 0;
    let setEvents = 0;
    for (const key of Object.keys(roleset)) {
      const count = Number(roleset[key]) || 0;
      const name = key.split(":")[0];
      const banished = isBanishedKey(key);

      if (name === RETIRED_EVENT) {
        changed = true;
        changes.push(`removed ${key} x${count}`);
        if (!banished) {
          setNoEvent += count;
          setEvents += count;
        }
        continue;
      }

      const { newKey, changed: keyChanged } = replaceRetiredRoleKey(key);
      if (keyChanged) {
        changed = true;
        const change = `${key} -> ${newKey}`;
        if (!changes.includes(change)) changes.push(change);
      }

      if (!isBanishedKey(newKey) && isEventKey(newKey)) setEvents += count;
      next[newKey] = (next[newKey] || 0) + count;
    }
    if (setNoEvent > 0) {
      noEvent += setNoEvent;
      events += setEvents;
    }
    return next;
  });

  const chance =
    noEvent > 0 && events > 0 ? Math.round((100 * noEvent) / events) : null;

  return {
    newRoles: JSON.stringify(newRoles),
    changed,
    changes,
    chance,
  };
}

function computeHash(doc, newRolesString, noEventChance) {
  const plain = doc.toObject();
  const countObj =
    doc.count instanceof Map ? Object.fromEntries(doc.count) : doc.count;
  const hashed = {
    ...plain,
    roles: newRolesString,
    count: JSON.stringify(countObj),
  };
  if (noEventChance != null) hashed.NoEventChance = noEventChance;
  return oHash(hashed);
}

const RETIRED_ROLE = "Hitler";
const REPLACEMENT_ROLE = "Dictator";
const RETIRED_GAME = "Secret Hitler";
const REPLACEMENT_GAME = "Secret Dictator";

function renameHitlerRoleKey(key) {
  if (typeof key !== "string") return { key, changed: false };
  const colonIdx = key.indexOf(":");
  const name = colonIdx === -1 ? key : key.slice(0, colonIdx);
  if (name !== RETIRED_ROLE) return { key, changed: false };
  const suffix = colonIdx === -1 ? "" : key.slice(colonIdx);
  return { key: REPLACEMENT_ROLE + suffix, changed: true };
}

function rewriteHitlerProse(text) {
  if (typeof text !== "string" || text.toLowerCase().indexOf("hitler") === -1) {
    return { text, changed: false };
  }
  const next = text
    .replace(/secret hitler/gi, REPLACEMENT_GAME)
    .replace(/\bHITLER\b/g, REPLACEMENT_ROLE)
    .replace(/\bHitler\b/g, REPLACEMENT_ROLE)
    .replace(/\bhitler\b/g, REPLACEMENT_ROLE);
  return { text: next, changed: next !== text };
}

function rewriteHitlerRolesJson(rolesJson) {
  const roles = JSON.parse(rolesJson);
  if (!Array.isArray(roles)) {
    return { newRoles: rolesJson, changed: false, changes: [] };
  }

  let changed = false;
  const changes = [];
  const newRoles = roles.map((roleset) => {
    if (!roleset || typeof roleset !== "object" || Array.isArray(roleset)) {
      return roleset;
    }
    const next = {};
    for (const key of Object.keys(roleset)) {
      const count = Number(roleset[key]) || 0;
      const { key: newKey, changed: keyChanged } = renameHitlerRoleKey(key);
      if (keyChanged) {
        changed = true;
        const change = `${key} -> ${newKey}`;
        if (!changes.includes(change)) changes.push(change);
      }
      next[newKey] = (next[newKey] || 0) + count;
    }
    return next;
  });

  return {
    newRoles: changed ? JSON.stringify(newRoles) : rolesJson,
    changed,
    changes,
  };
}

function mergeStatNodes(a, b) {
  if (typeof a === "number" && typeof b === "number") return a + b;
  if (
    a &&
    b &&
    typeof a === "object" &&
    typeof b === "object" &&
    !Array.isArray(a) &&
    !Array.isArray(b)
  ) {
    const out = { ...a };
    for (const [key, value] of Object.entries(b)) {
      out[key] = Object.prototype.hasOwnProperty.call(out, key)
        ? mergeStatNodes(out[key], value)
        : value;
    }
    return out;
  }
  return b;
}

function rewriteRoleKeyedMap(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { map: obj, changed: false };
  }
  const src = obj instanceof Map ? Object.fromEntries(obj) : obj;
  const next = {};
  let changed = false;
  for (const [key, value] of Object.entries(src)) {
    const { key: newKey, changed: keyChanged } = renameHitlerRoleKey(key);
    if (keyChanged) changed = true;
    next[newKey] = Object.prototype.hasOwnProperty.call(next, newKey)
      ? mergeStatNodes(next[newKey], value)
      : value;
  }
  return { map: changed ? next : obj, changed };
}

function rewriteRoleRows(rows) {
  if (!Array.isArray(rows)) return { rows, changed: false };
  let changed = false;
  const next = rows.map((row) => {
    if (!Array.isArray(row) || typeof row[0] !== "string") return row;
    const { key, changed: keyChanged } = renameHitlerRoleKey(row[0]);
    if (!keyChanged) return row;
    changed = true;
    const copy = row.slice();
    copy[0] = key;
    return copy;
  });
  return { rows: changed ? next : rows, changed };
}

function rewriteHistoryRoles(historyJson) {
  if (typeof historyJson !== "string" || historyJson.indexOf(RETIRED_ROLE) === -1) {
    return { history: historyJson, changed: false };
  }
  let history;
  try {
    history = JSON.parse(historyJson);
  } catch (e) {
    return { history: historyJson, changed: false };
  }
  if (!history || typeof history !== "object") {
    return { history: historyJson, changed: false };
  }

  let changed = false;
  for (const state of Object.values(history)) {
    if (!state || typeof state !== "object" || !state.roles) continue;
    if (typeof state.roles !== "object" || Array.isArray(state.roles)) continue;
    const nextRoles = {};
    for (const [playerId, appearance] of Object.entries(state.roles)) {
      if (typeof appearance !== "string") {
        nextRoles[playerId] = appearance;
        continue;
      }
      const { key, changed: keyChanged } = renameHitlerRoleKey(appearance);
      if (keyChanged) changed = true;
      nextRoles[playerId] = key;
    }
    state.roles = nextRoles;
  }

  return {
    history: changed ? JSON.stringify(history) : historyJson,
    changed,
  };
}

function rewritePlayerRoleMap(mapJson) {
  if (typeof mapJson !== "string" || mapJson.indexOf(RETIRED_ROLE) === -1) {
    return { map: mapJson, changed: false };
  }
  let parsed;
  try {
    parsed = JSON.parse(mapJson);
  } catch (e) {
    return { map: mapJson, changed: false };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { map: mapJson, changed: false };
  }
  const { map, changed } = rewriteRoleKeyedMap(parsed);
  return {
    map: changed ? JSON.stringify(map) : mapJson,
    changed,
  };
}

function rewriteFavoriteId(id) {
  if (typeof id !== "string") return { id, changed: false };
  const colonIdx = id.indexOf(":");
  if (colonIdx === -1) {
    const renamed = renameHitlerRoleKey(id);
    return { id: renamed.key, changed: renamed.changed };
  }

  let game = id.slice(0, colonIdx);
  let role = id.slice(colonIdx + 1);
  let changed = false;
  if (game === RETIRED_GAME) {
    game = REPLACEMENT_GAME;
    changed = true;
  }
  const renamed = renameHitlerRoleKey(role);
  if (renamed.changed) {
    role = renamed.key;
    changed = true;
  }
  return { id: changed ? `${game}:${role}` : id, changed };
}

function rewriteStatsNode(value) {
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const res = rewriteStatsNode(item);
      if (res.changed) changed = true;
      return res.value;
    });
    return { value: changed ? next : value, changed };
  }

  if (value && typeof value === "object") {
    const next = {};
    let changed = false;
    for (const [key, child] of Object.entries(value)) {
      let newKey = key;
      if (key === RETIRED_GAME) {
        newKey = REPLACEMENT_GAME;
        changed = true;
      } else {
        const renamed = renameHitlerRoleKey(key);
        if (renamed.changed) {
          newKey = renamed.key;
          changed = true;
        }
      }
      const res = rewriteStatsNode(child);
      if (res.changed) changed = true;
      next[newKey] = Object.prototype.hasOwnProperty.call(next, newKey)
        ? mergeStatNodes(next[newKey], res.value)
        : res.value;
    }
    return { value: changed ? next : value, changed };
  }

  if (value === RETIRED_GAME) return { value: REPLACEMENT_GAME, changed: true };
  if (typeof value === "string") {
    const renamed = renameHitlerRoleKey(value);
    return { value: renamed.key, changed: renamed.changed };
  }
  return { value, changed: false };
}

function computeDictatorHash(doc, overrides) {
  const plain = doc.toObject();
  const countObj =
    doc.count instanceof Map ? Object.fromEntries(doc.count) : doc.count;
  return oHash({
    ...plain,
    ...overrides,
    count: JSON.stringify(countObj),
  });
}

async function migrateSecretDictator() {
  const setups = await models.Setup.find({
    gameType: { $in: [RETIRED_GAME, REPLACEMENT_GAME] },
  });
  const setupObjectIds = [];
  let setupsUpdated = 0;

  for (const setup of setups) {
    setupObjectIds.push(setup._id);
    const changes = [];
    let roles = setup.roles;
    try {
      const rewritten = rewriteHitlerRolesJson(setup.roles || "[]");
      if (rewritten.changed) {
        roles = rewritten.newRoles;
        changes.push(...rewritten.changes);
      }
    } catch (e) {
      logger.error(`Setup ${setup.id}: could not parse roles`, e);
      continue;
    }

    const plays = rewriteRoleKeyedMap(setup.rolePlays);
    const wins = rewriteRoleKeyedMap(setup.roleWins);
    const name = rewriteHitlerProse(setup.name || "");
    const description = rewriteHitlerProse(setup.description || "");
    const gameTypeChanged = setup.gameType === RETIRED_GAME;
    if (plays.changed) changes.push("rolePlays");
    if (wins.changed) changes.push("roleWins");
    if (name.changed) changes.push("name");
    if (description.changed) changes.push("description");
    if (gameTypeChanged) changes.push(`${RETIRED_GAME} -> ${REPLACEMENT_GAME}`);
    if (!changes.length) continue;

    const overrides = { roles };
    if (gameTypeChanged) overrides.gameType = REPLACEMENT_GAME;
    if (name.changed) overrides.name = name.text;
    if (description.changed) overrides.description = description.text;
    if (plays.changed) overrides.rolePlays = plays.map;
    if (wins.changed) overrides.roleWins = wins.map;

    const update = {
      ...overrides,
      hash: computeDictatorHash(setup, overrides),
    };

    logger.info(
      `Setup ${setup.id} (${setup.name || "unnamed"}): ${changes.join("; ")}`
    );
    if (!DRY_RUN) {
      await models.Setup.updateOne({ id: setup.id }, { $set: update });
    }
    setupsUpdated++;
  }

  const versionById = new Map();
  const versionOr = [
    { "rolePlays.Hitler": { $exists: true } },
    { "roleWins.Hitler": { $exists: true } },
    { "setupStats.roleAgg.Hitler": { $exists: true } },
  ];
  if (setupObjectIds.length) {
    versionOr.push({ setup: { $in: setupObjectIds } });
  }
  const versions = await models.SetupVersion.find({ $or: versionOr });
  for (const version of versions) versionById.set(String(version._id), version);

  let versionsUpdated = 0;
  for (const version of versionById.values()) {
    const update = {};
    const plays = rewriteRoleKeyedMap(version.rolePlays);
    const wins = rewriteRoleKeyedMap(version.roleWins);
    const manifest = rewriteHitlerProse(version.manifest || "");
    if (plays.changed) update.rolePlays = plays.map;
    if (wins.changed) update.roleWins = wins.map;
    if (manifest.changed) update.manifest = manifest.text;

    if (version.setupStats && typeof version.setupStats === "object") {
      const setupStats = JSON.parse(JSON.stringify(version.setupStats));
      let statsChanged = false;
      if (setupStats.roleAgg) {
        const agg = rewriteRoleKeyedMap(setupStats.roleAgg);
        if (agg.changed) {
          setupStats.roleAgg = agg.map;
          statsChanged = true;
        }
      }
      if (setupStats.roleWinRates) {
        const rates = rewriteRoleKeyedMap(setupStats.roleWinRates);
        if (rates.changed) {
          setupStats.roleWinRates = rates.map;
          statsChanged = true;
        }
      }
      if (setupStats.roleRows) {
        const rows = rewriteRoleRows(setupStats.roleRows);
        if (rows.changed) {
          setupStats.roleRows = rows.rows;
          statsChanged = true;
        }
      }
      if (statsChanged) update.setupStats = setupStats;
    }

    if (!Object.keys(update).length) continue;
    logger.info(`SetupVersion ${version._id}: ${Object.keys(update).join(", ")}`);
    if (!DRY_RUN) {
      await models.SetupVersion.updateOne({ _id: version._id }, { $set: update });
    }
    versionsUpdated++;
  }

  const games = await models.Game.find({
    $or: [
      { type: RETIRED_GAME },
      { playerRoleMap: /Hitler/ },
      { history: /Hitler/ },
    ],
  }).select("id type playerRoleMap history");

  let gamesUpdated = 0;
  for (const game of games) {
    const update = {};
    const changes = [];
    if (game.type === RETIRED_GAME) {
      update.type = REPLACEMENT_GAME;
      changes.push("type");
    }
    const roleMap = rewritePlayerRoleMap(game.playerRoleMap || "");
    if (roleMap.changed) {
      update.playerRoleMap = roleMap.map;
      changes.push("playerRoleMap");
    }
    const history = rewriteHistoryRoles(game.history || "");
    if (history.changed) {
      update.history = history.history;
      changes.push("history roles");
    }
    if (!changes.length) continue;
    logger.info(`Game ${game.id}: ${changes.join(", ")}`);
    if (!DRY_RUN) {
      await models.Game.updateOne({ id: game.id }, { $set: update });
    }
    gamesUpdated++;
  }

  const stamps = await models.Stamp.find({
    $or: [
      { role: RETIRED_ROLE },
      { role: /^Hitler:/ },
      { gameType: RETIRED_GAME },
    ],
  }).select("role gameType");

  let stampsUpdated = 0;
  for (const stamp of stamps) {
    const update = {};
    const role = renameHitlerRoleKey(stamp.role || "");
    if (role.changed) update.role = role.key;
    if (stamp.gameType === RETIRED_GAME) update.gameType = REPLACEMENT_GAME;
    if (!Object.keys(update).length) continue;
    logger.info(`Stamp ${stamp._id}: ${JSON.stringify(update)}`);
    if (!DRY_RUN) {
      await models.Stamp.updateOne({ _id: stamp._id }, { $set: update });
    }
    stampsUpdated++;
  }

  const users = await models.User.find({
    $or: [
      { favoriteRoles: /Hitler/ },
      { "stats.Secret Hitler": { $exists: true } },
    ],
  }).select("id favoriteRoles stats");

  let usersUpdated = 0;
  for (const user of users) {
    const update = {};
    if (Array.isArray(user.favoriteRoles)) {
      let favChanged = false;
      const favoriteRoles = user.favoriteRoles.map((fav) => {
        const rewritten = rewriteFavoriteId(fav);
        if (rewritten.changed) favChanged = true;
        return rewritten.id;
      });
      if (favChanged) update.favoriteRoles = favoriteRoles;
    }
    const stats = rewriteStatsNode(user.stats || {});
    if (stats.changed) update.stats = stats.value;
    if (!Object.keys(update).length) continue;
    logger.info(`User ${user.id}: ${Object.keys(update).join(", ")}`);
    if (!DRY_RUN) {
      await models.User.updateOne({ id: user.id }, { $set: update });
    }
    usersUpdated++;
  }

  const roleVotes = await models.RoleVote.find({
    $or: [{ id: /Hitler/ }, { roleName: /Hitler/ }],
  }).select("id roleName");

  let votesUpdated = 0;
  for (const vote of roleVotes) {
    const update = {};
    const id = rewriteFavoriteId(vote.id || "");
    if (id.changed) update.id = id.id;
    if (typeof vote.roleName === "string") {
      const roleName = renameHitlerRoleKey(vote.roleName);
      if (roleName.changed) update.roleName = roleName.key;
      else if (vote.roleName === RETIRED_GAME) {
        update.roleName = REPLACEMENT_GAME;
      }
    }
    if (!Object.keys(update).length) continue;
    logger.info(`RoleVote ${vote._id}: ${JSON.stringify(update)}`);
    if (!DRY_RUN) {
      await models.RoleVote.updateOne({ _id: vote._id }, { $set: update });
    }
    votesUpdated++;
  }

  logger.info(
    DRY_RUN
      ? `Would update Secret Dictator data: ${setupsUpdated} setup(s), ${versionsUpdated} setup version(s), ${gamesUpdated} game(s), ${stampsUpdated} stamp(s), ${usersUpdated} user(s), ${votesUpdated} role vote(s).`
      : `Updated Secret Dictator data: ${setupsUpdated} setup(s), ${versionsUpdated} setup version(s), ${gamesUpdated} game(s), ${stampsUpdated} stamp(s), ${usersUpdated} user(s), ${votesUpdated} role vote(s).`
  );
}

async function migrate() {
  try {
    const { uri, options } = mongoConnectOptions();
    await mongoose.connect(uri, options);

    logger.info("Connected to database");
    if (DRY_RUN) logger.info("DRY RUN – no changes will be written");

    const setups = await models.Setup.find({ gameType: "Mafia" });
    let updated = 0;

    for (const setup of setups) {
      const { newRoles, changed, changes, chance } = removeNoEventFromRoles(
        setup.roles
      );

      if (!changed) continue;

      const newHash = computeHash(setup, newRoles, chance);
      const update = { roles: newRoles, hash: newHash };
      if (chance != null) {
        update.NoEventChance = chance;
        changes.push(`Chance of No Event: ${chance}%`);
      }

      logger.info(
        `Setup ${setup.id} (${setup.name || "unnamed"}): ${changes.join("; ")}`
      );

      if (!DRY_RUN) {
        await models.Setup.updateOne({ id: setup.id }, { $set: update });
      }
      updated++;
    }

    logger.info(
      DRY_RUN
        ? `Would update ${updated} Mafia setup(s).`
        : `Updated ${updated} Mafia setup(s).`
    );

    await migrateSecretDictator();
    process.exit(0);
  } catch (error) {
    logger.error("Migration failed:", error);
    process.exit(1);
  }
}

if (require.main === module) {
  migrate();
}

module.exports = {
  removeNoEventFromRoles,
  renameHitlerRoleKey,
  rewriteHitlerProse,
  rewriteHitlerRolesJson,
  rewriteRoleKeyedMap,
  rewriteHistoryRoles,
  rewriteFavoriteId,
  rewriteStatsNode,
};
