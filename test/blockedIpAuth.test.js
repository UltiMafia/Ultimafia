const assert = require("node:assert/strict");
const Module = require("node:module");
const schemas = require("../db/schemas");
const { createFingerprintMongo } = require("./helpers/fingerprintMongo");

describe("Blocked IP range restrictions", function () {
  this.timeout(20000);
  let database, models, handler, identity;
  const previous = new Map();
  const environment = new Map();
  function replace(relative, exports) {
    const filename = require.resolve(relative);
    if (!previous.has(filename)) previous.set(filename, require.cache[filename]);
    require.cache[filename] = { id: filename, filename, loaded: true, exports };
  }
  function reload(relative) {
    const filename = require.resolve(relative);
    if (!previous.has(filename)) previous.set(filename, require.cache[filename]);
    delete require.cache[filename];
    return require(relative);
  }
  before(async function () {
    database = await createFingerprintMongo();
    models = database.models;
    models.SiteActivity = models.User.db.model("SiteActivity", schemas.SiteActivity);
    models.FingerprintDiagnostic = models.User.db.model("FingerprintDiagnostic", schemas.FingerprintDiagnostic);
    for (const [name, value] of Object.entries({
      NODE_ENV: "test",
      EMAIL_DOMAINS: '["example.test"]',
      FIREBASE_JSON_FILE: "blocked-ip-firebase-fixture.json",
      IP_API_IGNORE: "true",
      FINGERPRINT_DIAGNOSTICS: "true",
    })) {
      environment.set(name, process.env[name]);
      process.env[name] = value;
    }
    replace("../db/models", models);
    replace("../modules/redis", { async hasPermission() { return true; }, async cacheUserPermissions() {} });
    replace("../modules/logging", () => ({ error() {}, warn() {}, info() {} }));
    replace("../modules/userEligibility", { async syncRankedCompetitiveAccess() {} });
    replace("../routes/report", { sendFlaggedUserDiscordAlert() {} });
    replace("../modules/emailAlias", { async findAliasAccount() { return null; } });
    replace("firebase-admin", {
      initializeApp() {}, credential: { cert() { return {}; } },
      auth() { return { async verifyIdToken() { return { ...identity, email_verified: true }; } }; },
    });
    replace("passport", { use() {}, serializeUser() {}, deserializeUser() {}, authenticate() { return () => {}; } });
    replace("passport-discord", { Strategy: class {} });
    reload("../modules/fingerprintBan");
    reload("../modules/fingerprintDiagnostics");
    reload("../modules/fingerprintLogin");
    reload("../modules/accountLinkage");
    reload("../modules/clientIp");
    reload("../modules/blockedIpRange");
    reload("../routes/utils");
    const originalRequire = Module.prototype.require;
    Module.prototype.require = function (name) {
      if (name === "../blocked-ip-firebase-fixture.json") return {};
      return originalRequire.apply(this, arguments);
    };
    try {
      const router = reload("../routes/auth");
      handler = router.stack.find((layer) => layer.route && layer.route.path === "/" && layer.route.methods.post).route.stack[0].handle;
    } finally { Module.prototype.require = originalRequire; }
  });
  beforeEach(async function () {
    await Promise.all(Object.values(models).map((model) => model.deleteMany({})));
    identity = { uid: "stored-uid", email: "login@example.test" };
  });
  after(async function () {
    for (const [filename, saved] of [...previous.entries()].reverse()) {
      if (saved) require.cache[filename] = saved;
      else delete require.cache[filename];
    }
    for (const [name, value] of environment) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    if (database) await database.close();
  });
  async function account(extra = {}) {
    return models.User.create({ id: "login-user", name: "login", email: [identity.email], fbUid: "stored-uid", deleted: false, ...extra });
  }
  async function login({ ip, remoteAddress } = {}) {
    const req = {
      body: { idToken: "valid", fingerprint: null },
      session: {},
      headers: { "x-forwarded-for": ip || "198.51.100.20" },
      connection: remoteAddress ? { remoteAddress } : {},
    };
    const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, send(value) { this.body = value; return this; }, sendStatus(code) { this.statusCode = code; return this; } };
    await handler(req, res);
    if (res.body?.signupToken) {
      req.body = { signupToken: res.body.signupToken, name: "NewPlayer" };
      await handler(req, res);
    }
    return { req, res };
  }

  for (const ip of ["172.56.104.0", "172.56.107.255", "172.56.108.0", "172.56.109.255"]) {
    it(`restricts a signup from blocked range ${ip}`, async function () {
      const { req, res } = await login({ ip });
      assert.equal(res.statusCode, 200);
      const user = await models.User.findOne({ email: identity.email }).lean();
      assert.equal(req.session.user.id, user.id);
      assert.equal(user.flagged, true);
      assert.deepEqual(user.ip, [ip]);
      assert.equal(await models.Ban.countDocuments({ userId: user.id, type: "ipFlag", permissions: "playGame" }), 1);
      assert.equal(await models.Notification.countDocuments({ user: user.id }), 1);
      const diagnostic = await models.FingerprintDiagnostic.findOne({ userId: user.id, source: "signup" }).select("+checks").lean();
      assert.equal(diagnostic.checks.blockedRange, "match");
      assert.equal(diagnostic.checks.restriction, "blocked-ip-range");
    });
  }

  for (const ip of ["172.56.103.255", "172.56.110.0", "198.51.100.20"]) {
    it(`does not restrict a signup from ${ip}`, async function () {
      const { req, res } = await login({ ip });
      assert.equal(res.statusCode, 200);
      const user = await models.User.findOne({ email: identity.email }).lean();
      assert.equal(req.session.user.id, user.id);
      assert.equal(user.flagged, false);
      assert.equal(await models.Ban.countDocuments({ userId: user.id, type: "ipFlag" }), 0);
    });
  }

  it("restricts an existing account that signs in from a blocked range, once", async function () {
    await account({ ip: ["203.0.113.5"] });
    let result = await login({ ip: "172.56.108.60" });
    assert.equal(result.res.statusCode, 200);
    assert.equal(result.req.session.user.id, "login-user");
    let user = await models.User.findOne({ id: "login-user" }).lean();
    assert.equal(user.flagged, true);
    assert.ok(user.ip.includes("172.56.108.60"));
    assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 1);
    assert.equal(await models.Notification.countDocuments({ user: "login-user" }), 1);

    result = await login({ ip: "172.56.108.60" });
    assert.equal(result.res.statusCode, 200);
    user = await models.User.findOne({ id: "login-user" }).lean();
    assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 1);
    assert.equal(await models.Notification.countDocuments({ user: "login-user" }), 1);
  });

  it("respects a moderator whitelist on later sign-ins from the blocked range", async function () {
    await account();
    await models.ModAction.create({ id: "w1", modId: "mod", name: "Whitelist", args: ["login-user"], date: Date.now() });
    const { res } = await login({ ip: "172.56.109.10" });
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ id: "login-user" }).lean();
    assert.equal(user.flagged, false);
    assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 0);
  });

  it("does not let a direct client spoof X-Forwarded-For to claim a blocked IP", async function () {
    const { res } = await login({ ip: "172.56.108.10", remoteAddress: "203.0.113.7" });
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ email: identity.email }).lean();
    assert.deepEqual(user.ip, ["203.0.113.7"]);
    assert.equal(user.flagged, false);
    assert.equal(await models.Ban.countDocuments({ userId: user.id, type: "ipFlag" }), 0);
  });

  it("resolves the real client behind the trusted proxy from a forged forwarded chain", async function () {
    const { res } = await login({ ip: "6.6.6.6, 172.56.108.44", remoteAddress: "172.18.0.3" });
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ email: identity.email }).lean();
    assert.deepEqual(user.ip, ["172.56.108.44"]);
    assert.equal(user.flagged, true);
    assert.equal(await models.Ban.countDocuments({ userId: user.id, type: "ipFlag" }), 1);
  });

  it("does not let a direct client spoof X-Forwarded-For to look like a normal IP", async function () {
    const { res } = await login({ ip: "198.51.100.20", remoteAddress: "172.56.108.10" });
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ email: identity.email }).lean();
    assert.deepEqual(user.ip, ["172.56.108.10"]);
    assert.equal(user.flagged, true);
  });
});
