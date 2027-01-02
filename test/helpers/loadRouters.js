const constants = require("../../data/constants");
const errors = require("../../lib/errors");
const libUtils = require("../../lib/Utils");
const Random = require("../../lib/Random");
const roleData = require("../../data/roles");
const modifiers = require("../../data/modifiers");
const gameSettings = require("../../data/gamesettings");
const setupRoleValidation = require("../../modules/setupRoleValidation");
const bounceMaps = require("../../shared/bounceMaps");
const publicModLog = require("../../modules/publicModLog");
const { loadModule } = require("./vmModuleLoader");

const actual = (request) => require(request);

function logger() {
  return {
    error(error) {
      throw error;
    },
    warn(error) {
      throw error;
    },
    info() {},
    debug() {},
  };
}

function routeUtils(overrides = {}) {
  return {
    verifyLoggedIn: async () => "user-1",
    verifyPermission: async () => true,
    createModAction: async () => {},
    rateLimit: async () => true,
    ...overrides,
  };
}

function defaultRedis(overrides = {}) {
  return {
    getUserInfo: async () => null,
    getUserStatus: async () => "offline",
    getUserPermissions: async () => ({ rank: 0, perms: {} }),
    inGame: async () => null,
    cacheUserInfo: async () => {},
    hasPermission: async () => false,
    hasPermissions: async () => false,
    ...overrides,
  };
}

function defaultModels(overrides = {}) {
  return {
    User: {
      findOne: () => ({
        select: () => ({ lean: async () => null }),
        lean: async () => null,
      }),
      updateOne: () => ({ exec: async () => ({ matchedCount: 1 }) }),
    },
    ...overrides,
  };
}

function loadUserRouter(overrides = {}) {
  const models = overrides.models || defaultModels();
  const redis = overrides.redis || defaultRedis();
  const routeUtilsMock = overrides.routeUtils || routeUtils();
  const deps = {
    express: actual("express"),
    bluebird: actual("bluebird"),
    formidable: actual("formidable"),
    sharp: actual("sharp"),
    shortid: actual("shortid"),
    color: actual("color"),
    axios: actual("axios"),
    "firebase-admin": actual("firebase-admin"),
    mongodb: actual("mongodb"),
    fs: require("node:fs"),
    "../db/models": models,
    "../modules/redis": redis,
    "./utils": routeUtilsMock,
    "../lib/Utils": libUtils,
    "../lib/dateOnly": require("../../lib/dateOnly"),
    "../shared/colors": require("../../shared/colors"),
    "../data/constants": constants,
    "../lib/errors": errors,
    "../modules/wrapped": {},
    "../modules/githubContributions": {},
    "../modules/siteSettings": { guestSignupsEnabled: async () => true },
    "../modules/blocks": { usersBlockEachOther: async () => false },
    "../modules/accountEmail": {},
    "../modules/userEvidence": {},
    "../modules/gameReviewAccess": { canReviewGame: () => false },
    "../modules/stockMarket": {},
    "../modules/skillRating": { MIN_RATED_GAMES: 0 },
    "../db/stats": {},
    "../modules/logging": logger,
    ...overrides.dependencies,
  };
  return loadModule("routes/user.js", deps, { missing: "empty" });
}

function loadModRouter(overrides = {}) {
  const models = overrides.models || defaultModels();
  const redis = overrides.redis || defaultRedis();
  const routeUtilsMock = overrides.routeUtils || routeUtils();
  const deps = {
    express: actual("express"),
    shortid: actual("shortid"),
    crypto: actual("crypto"),
    fs: require("node:fs"),
    "firebase-admin": actual("firebase-admin"),
    "../data/constants": constants,
    "../modules/publicModLog": publicModLog,
    "../db/models": models,
    "../modules/redis": redis,
    "./utils": routeUtilsMock,
    "../lib/errors": errors,
    "../lib/Random": Random,
    "../modules/logging": logger,
    "../modules/gameLoadBalancer": {},
    "../modules/accountLinkage": {},
    "../modules/roleIconCreditUtils": {},
    "../modules/githubContributions": {},
    "../modules/fortunePoints": {},
    "../modules/skillRating": {},
    "../modules/blocks": {},
    "../modules/banAppeals": {},
    "../modules/plotArmor": { isArmored: () => false, plotArmorStartupWarning: () => {} },
    "../modules/siteSettings": { setSiteSetting: async () => {}, guestSignupsEnabled: async () => true },
    "../modules/devApi/keys": {},
    "../data/trophies": {},
    "../data/DailyChallenge": {},
    "../data/roles": roleData,
    ...overrides.dependencies,
  };
  return loadModule("routes/mod.js", deps, { missing: "empty" });
}

function loadSetupRouter(overrides = {}) {
  const models = overrides.models || defaultModels();
  const redis = overrides.redis || defaultRedis();
  const routeUtilsMock = overrides.routeUtils || routeUtils();
  const deps = {
    express: actual("express"),
    shortid: actual("shortid"),
    "object-hash": actual("object-hash"),
    mongoose: actual("mongoose"),
    mongodb: actual("mongodb"),
    diff: actual("diff"),
    "../db/models": models,
    "../modules/redis": redis,
    "./utils": routeUtilsMock,
    "../data/constants": constants,
    "../data/roles": roleData,
    "../data/modifiers": modifiers,
    "../data/gamesettings": gameSettings,
    "../modules/setupRoleValidation": setupRoleValidation,
    "../modules/fortunePoints": {},
    "../modules/logging": logger,
    "../lib/errors": errors,
    "../modules/devApi/requestUser": { requestUserObjectId: async () => null },
    "../shared/bounceMaps": bounceMaps,
    "mocha/lib/reporters": { min: () => {} },
    ...overrides.dependencies,
  };
  return loadModule("routes/setup.js", deps, { missing: "empty" });
}

module.exports = {
  loadUserRouter,
  loadModRouter,
  loadSetupRouter,
  routeUtils,
  logger,
};
