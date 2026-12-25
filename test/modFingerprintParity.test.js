const chai = require("chai");
const { createFingerprintMongo } = require("./helpers/fingerprintMongo");

const should = chai.should();

// These tests intentionally load the production router and utils module.  The
// only substitutes are process boundaries (Redis, logging, Firebase, and game
// services); Mongo models, getAltAccountIds, and banUser remain real.
function loadModerationRouter(models, redis) {
  const paths = [
    "../db/models",
    "../modules/redis",
    "../modules/logging",
    "../modules/gameLoadBalancer",
    "../modules/roleIconCreditUtils",
    "../modules/fortunePoints",
    "../modules/skillRating",
    "firebase-admin",
    "../modules/accountLinkage",
    "../routes/utils",
    "../modules/plotArmor",
    "../modules/banAppeals",
    "../routes/mod",
  ].map(require.resolve);
  const previous = new Map(paths.map((path) => [path, require.cache[path]]));
  const put = (request, exports) => {
    const path = require.resolve(request);
    require.cache[path] = { id: path, filename: path, loaded: true, exports };
  };

  put("../db/models", models);
  put("../modules/redis", redis);
  put("../modules/logging", () => ({ error() {}, warn() {}, info() {} }));
  put("../modules/gameLoadBalancer", { leaveGame: async () => {} });
  put("../modules/roleIconCreditUtils", {});
  put("../modules/fortunePoints", {});
  put("../modules/skillRating", {});
  put("firebase-admin", {});
  delete require.cache[require.resolve("../modules/accountLinkage")];
  delete require.cache[require.resolve("../routes/utils")];
  // The mod routes sign site-banned users out through banAppeals, so it must
  // use these models too, even if another file in this worker loaded it.
  delete require.cache[require.resolve("../modules/plotArmor")];
  delete require.cache[require.resolve("../modules/banAppeals")];
  delete require.cache[require.resolve("../routes/mod")];
  const router = require("../routes/mod");

  return {
    router,
    restore() {
      for (const path of paths) {
        if (previous.get(path)) require.cache[path] = previous.get(path);
        else delete require.cache[path];
      }
    },
  };
}

function findHandler(router, method, path) {
  const layer = router.stack.find(
    (entry) => entry.route && entry.route.path === path && entry.route.methods[method]
  );
  if (!layer) throw new Error(`Missing ${method.toUpperCase()} ${path}`);
  return layer.route.stack[0].handle;
}

function response() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    send(value) { this.body = value; return this; },
    json(value) { this.body = value; return this; },
    sendStatus(code) { this.statusCode = code; this.body = String(code); return this; },
  };
}

function request({ userId = "mod", body = {}, query = {} } = {}) {
  return { session: { user: { id: userId } }, body, query, headers: {}, connection: {} };
}

function fingerprint(stable, platform = "web") {
  return { platform, stable, unstable: "device" };
}

describe("moderation fingerprint parity endpoints", function () {
  this.timeout(15000);
  let database;
  let models;
  let routerLoad;
  let handlers;
  let ranks;
  let allowed;

  before(async function () {
    database = await createFingerprintMongo();
    models = database.models;
    models.FingerprintDiagnostic = models.User.db.model(
      "FingerprintDiagnostic", require("../db/schemas").FingerprintDiagnostic
    );
    ranks = new Map();
    allowed = new Set();
    const redis = {
      async getUserRank(id) { return ranks.get(id); },
      async hasPermission(id, permission, rank) {
        return allowed.has(`${id}:${permission || "*"}`) && (rank == null || (ranks.get(id) || 0) >= rank);
      },
      async hasPermissions() { return false; },
      async cacheUserPermissions() {},
      async cacheUserInfo() {},
      async getUserStatus() { return "offline"; },
      async getBasicUserInfo() { return null; },
    };
    routerLoad = loadModerationRouter(models, redis);
    handlers = {
      diagnostics: findHandler(routerLoad.router, "get", "/fingerprintDiagnostics"),
      alts: findHandler(routerLoad.router, "get", "/alts"),
      ban: findHandler(routerLoad.router, "post", "/ban"),
      unban: findHandler(routerLoad.router, "post", "/unban"),
      link: findHandler(routerLoad.router, "post", "/linkAccounts"),
      unlink: findHandler(routerLoad.router, "post", "/unlinkAccounts"),
      clear: findHandler(routerLoad.router, "post", "/clearAllIPs"),
    };
  });

  after(async function () {
    if (routerLoad) routerLoad.restore();
    if (database) await database.close();
  });

  beforeEach(async function () {
    await Promise.all(Object.values(models).map((model) => model.deleteMany({})));
    ranks.clear();
    allowed.clear();
    ranks.set("mod", 10);
    ["ban", "unban", "viewAlts", "clearAllIPs"].forEach((permission) => allowed.add(`mod:${permission}`));
  });

  it("returns all diagnostics without a 20-row limit", async function () {
    await models.FingerprintDiagnostic.create(
      Array.from({ length: 25 }, (_, i) => ({
        userId: "target",
        source: "login",
        at: new Date(Date.now() - i * 1000),
        components: { i },
      }))
    );
    const res = response();
    await handlers.diagnostics(request({ query: { userId: "target" } }), res);
    res.statusCode.should.equal(200);
    res.body.should.have.length(25);
  });

  it("returns diagnostics with or without components without logging a mod action", async function () {
    const components = { language: "en" };
    await models.FingerprintDiagnostic.create({
      userId: "target", ip: "198.51.100.9", expiresAt: new Date(Date.now() + 60000), components,
    });
    const routeUtils = require("../routes/utils");
    const original = routeUtils.createModAction;
    const calls = [];
    routeUtils.createModAction = async (...args) => { calls.push(args); };
    try {
      for (const include of [false, true]) {
        const query = { userId: "target" };
        if (include) query.components = "true";
        const res = response();
        await handlers.diagnostics(request({ query }), res);
        res.statusCode.should.equal(200);
        res.headers["Cache-Control"].should.equal("no-store");
        res.body.should.have.length(1);
        res.body[0].userId.should.equal("target");
        res.body[0].ip.should.equal("198.51.100.9");
        if (include) res.body[0].components.should.deep.equal(components);
        else res.body[0].should.not.have.property("components");
        calls.should.be.empty;
      }
    } finally {
      routeUtils.createModAction = original;
    }
  });

  it("requires clearAllIPs for diagnostic views and prevents caching denials", async function () {
    allowed.delete("mod:clearAllIPs");
    const res = response();
    await handlers.diagnostics(request({ query: { userId: "target", components: "true" } }), res);
    res.statusCode.should.equal(403);
    res.headers["Cache-Control"].should.equal("no-store");
  });

  it("denies anonymous, token-authenticated and malformed diagnostic requests", async function () {
    const anonymous = response();
    await handlers.diagnostics(
      { session: {}, query: { userId: "target" }, headers: {}, connection: {} },
      anonymous
    );
    anonymous.statusCode.should.equal(401);

    const malformed = response();
    await handlers.diagnostics(request({ query: { userId: "../bad" } }), malformed);
    malformed.statusCode.should.equal(400);

    const routeUtils = require("../routes/utils");
    const originalVerify = routeUtils.verifyLoggedIn;
    routeUtils.verifyLoggedIn = async () => "mod";
    try {
      const tokenRequest = request({ query: { userId: "target" } });
      tokenRequest.devApi = true;
      const denied = response();
      await handlers.diagnostics(tokenRequest, denied);
      denied.statusCode.should.equal(403);
    } finally {
      routeUtils.verifyLoggedIn = originalVerify;
    }
  });

  async function users(documents) {
    await models.User.create(documents.map((document) => ({ deleted: false, ...document })));
  }

  it("/alts returns exact, de-duplicated IP and fingerprint matches without exposing fingerprints", async function () {
    await users([
      { id: "target", name: "Target", ip: ["198.51.100.1"], fingerprints: [fingerprint("shared")] },
      { id: "both", name: "Both", ip: ["198.51.100.1"], fingerprints: [fingerprint("shared")] },
      { id: "ip-only", name: "IP", ip: ["198.51.100.1"] },
      { id: "fingerprint-only", name: "Fingerprint", fingerprints: [fingerprint("shared")] },
      { id: "different-platform", name: "Other", fingerprints: [fingerprint("shared", "ios")] },
      { id: "different-stable", name: "Other2", fingerprints: [fingerprint("other")] },
    ]);
    const res = response();
    await handlers.alts(request({ query: { userId: "target" } }), res);

    res.statusCode.should.equal(200);
    res.body.map((user) => user.id).sort().should.deep.equal(["both", "fingerprint-only", "ip-only", "target"]);
    JSON.stringify(res.body).should.not.contain("fingerprints");
    new Set(res.body.map((user) => user.id)).size.should.equal(res.body.length);
  });

  [
    ["forum", "forum"], ["chat", "chat"], ["game", "game"],
    ["ranked", "playRanked"], ["competitive", "playCompetitive"], ["site", "site"],
  ].forEach(([banType, storedType]) => {
    it(`/ban ${banType} persists real bans for IP-only and fingerprint-only alts but excludes higher ranks`, async function () {
      await users([
        { id: "target", name: "Target", ip: ["198.51.100.2"], fingerprints: [fingerprint("ban-shared")] },
        { id: "ip-alt", name: "IP alt", ip: ["198.51.100.2"] },
        { id: "fingerprint-alt", name: "Fingerprint alt", fingerprints: [fingerprint("ban-shared")] },
        { id: "higher-alt", name: "Higher", fingerprints: [fingerprint("ban-shared")] },
      ]);
      ["target", "ip-alt", "fingerprint-alt"].forEach((id) => ranks.set(id, 2));
      ranks.set("higher-alt", 11);
      await models.Session.create([
        { session: { user: { id: "target" } } },
        { session: { user: { id: "ip-alt" } } },
        { session: { user: { id: "fingerprint-alt" } } },
      ]);
      const res = response();
      await handlers.ban(request({ body: { userId: "target", length: "1 hour", banType, reason: "Test reason" } }), res);

      res.statusCode.should.equal(200);
      const bans = await models.Ban.find({ type: storedType, auto: false }).lean();
      bans.map((ban) => ban.userId).sort().should.deep.equal(["fingerprint-alt", "ip-alt", "target"]);
      if (banType === "site") {
        const banned = await models.User.find({ banned: true }).select("id -_id").lean();
        banned.map((user) => user.id).sort().should.deep.equal(["fingerprint-alt", "ip-alt", "target"]);
        // Signed out everywhere; each session now only opens the ban page.
        (await models.Session.countDocuments({ "session.user": { $exists: true } })).should.equal(0);
        (await models.Session.distinct("session.siteBan.userId")).sort().should.deep.equal(["fingerprint-alt", "ip-alt", "target"]);
      }
    });
  });

  it("/unban reverses direct fingerprint and IP bans while preserving auto bans", async function () {
    await users([
      { id: "target", name: "Target", ip: ["198.51.100.3"], fingerprints: [fingerprint("unban-shared")] },
      { id: "ip-alt", name: "IP", ip: ["198.51.100.3"] },
      { id: "fingerprint-alt", name: "FP", fingerprints: [fingerprint("unban-shared")] },
    ]);
    ["target", "ip-alt", "fingerprint-alt"].forEach((id) => ranks.set(id, 2));
    const banRes = response();
    await handlers.ban(request({ body: { userId: "target", length: "1 hour", banType: "site", reason: "Test reason" } }), banRes);
    await models.Ban.create({ id: "automatic", userId: "fingerprint-alt", type: "site", auto: true, expires: 0, permissions: ["signIn"] });
    const res = response();
    await handlers.unban(request({ body: { userId: "target", banType: "site" } }), res);

    res.statusCode.should.equal(200);
    const remaining = await models.Ban.find({ type: "site" }).lean();
    remaining.map((ban) => `${ban.userId}:${ban.auto}`).should.deep.equal(["fingerprint-alt:true"]);
    (await models.User.countDocuments({ banned: true })).should.equal(0);
  });

  it("/ban refuses a target at the moderator's rank and writes no bans", async function () {
    await users([{ id: "equal-rank", name: "Equal", fingerprints: [fingerprint("rank")]}]);
    ranks.set("equal-rank", 10);
    const res = response();
    await handlers.ban(request({ body: { userId: "equal-rank", length: "1 hour", banType: "site", reason: "Test reason" } }), res);
    res.statusCode.should.equal(403);
    (await models.Ban.countDocuments({})).should.equal(0);
  });

  ["ip", "fingerprint"].forEach((linkType) => {
    it(`/unlinkAccounts preserves ${linkType} evidence but excludes only the pair from alts and bans`, async function () {
      const shared = linkType === "ip" ? { ip: ["198.51.100.4"] } : { fingerprints: [fingerprint("unlink-shared")] };
      await users(["one", "two", "third"].map((id) => ({ id, name: id, ...shared })));
      ["one", "two", "third"].forEach((id) => ranks.set(id, 2));
      await models.FingerprintDiagnostic.create({ userId: "one", source: "login", ip: "198.51.100.4", fingerprint: fingerprint("unlink-shared") });
      const res = response();
      await handlers.unlink(request({ body: { userId1: "one", userId2: "two" } }), res);
      res.statusCode.should.equal(200);
      res.body.removedIpCount.should.equal(0);
      res.body.removedFingerprintCount.should.equal(0);
      res.body.evidencePreserved.should.equal(true);
      res.body.message.should.include("preserved");
      res.body.should.not.have.property("removed");
      JSON.stringify(res.body).should.not.include("198.51.100.4");
      for (const id of ["one", "two", "third"]) {
        const user = await models.User.findOne({ id }).lean();
        for (const key of Object.keys(shared)) user[key].should.deep.equal(shared[key]);
      }
      const diagnostic = await models.FingerprintDiagnostic.findOne({ userId: "one" }).select("+ip +fingerprint").lean();
      diagnostic.ip.should.equal("198.51.100.4");
      diagnostic.fingerprint.should.deep.equal(fingerprint("unlink-shared"));
      const alts = response();
      await handlers.alts(request({ query: { userId: "one" } }), alts);
      alts.body.map((user) => user.id).sort().should.deep.equal(["one", "third"]);
      const reverse = response();
      await handlers.alts(request({ query: { userId: "two" } }), reverse);
      reverse.body.map((user) => user.id).sort().should.deep.equal(["third", "two"]);
      for (const banType of ["site", "game"]) {
        const banned = response();
        await handlers.ban(request({ body: { userId: "one", length: "1 hour", banType, reason: "Test separation" } }), banned);
        banned.statusCode.should.equal(200);
        const bans = await models.Ban.find({ type: banType, auto: false }).lean();
        bans.map((ban) => ban.userId).sort().should.deep.equal(["one", "third"]);
      }
      (await models.User.findOne({ id: "two" }).lean()).banned.should.not.equal(true);
    });
  });

  it("lets staff remove a manual pair after soft deletion and audits both actions", async function () {
    await users([{ id: "one", name: "One" }, { id: "two", name: "Two" }]);
    const body = { userId1: "one", userId2: "two" };
    const linked = response();
    await handlers.link(request({ body }), linked);
    linked.statusCode.should.equal(200);
    (await models.ManualAccountLink.countDocuments()).should.equal(1);
    await models.User.updateOne({ id: "two" }, { $set: { deleted: true } });
    const removed = response();
    await handlers.unlink(request({ body }), removed);
    removed.statusCode.should.equal(200);
    (await models.ManualAccountLink.countDocuments()).should.equal(0);
    const logs = await models.ModAction.find({ modId: "mod" }).lean();
    logs.map((row) => row.name).sort().should.deep.equal(["Link Accounts", "Unlink Accounts"]);
  });

  it("/unlinkAccounts denies insufficient permissions and rejects missing or self arguments", async function () {
    await users([{ id: "one", name: "One" }, { id: "two", name: "Two" }]);
    allowed.delete("mod:viewAlts");
    const denied = response();
    await handlers.unlink(request({ body: { userId1: "one", userId2: "two" } }), denied);
    denied.statusCode.should.equal(403);
    allowed.add("mod:viewAlts");
    const missing = response();
    await handlers.unlink(request({ body: { userId1: "one" } }), missing);
    missing.statusCode.should.equal(400);
    const self = response();
    await handlers.unlink(request({ body: { userId1: "one", userId2: "one" } }), self);
    self.statusCode.should.equal(400);
  });

  it("/clearAllIPs clears both IP and fingerprint evidence", async function () {
    await users([{ id: "one", name: "One", ip: ["198.51.100.5"], fingerprints: [fingerprint("clear")] }]);
    const res = response();
    await handlers.clear(request(), res);
    res.statusCode.should.equal(200);
    const user = await models.User.findOne({ id: "one" }).lean();
    should.equal(user.ip, undefined);
    should.equal(user.fingerprints, undefined);
  });
});
