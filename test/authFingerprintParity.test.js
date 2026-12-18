const assert = require("node:assert/strict");
const Module = require("node:module");
const schemas = require("../db/schemas");
const { createFingerprintMongo } = require("./helpers/fingerprintMongo");

describe("Firebase auth fingerprint evidence parity", function () {
  this.timeout(20000);
  let database, models, handler, identity, discordVerify;
  const previous = new Map();
  const environment = new Map();
  const fp = { platform: "web", stable: "auth-device", unstable: "exact" };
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
    for (const [name, value] of Object.entries({ NODE_ENV: "test", EMAIL_DOMAINS: '["example.test"]', FIREBASE_JSON_FILE: "parity-firebase-fixture.json", IP_API_IGNORE: "true", FINGERPRINT_DIAGNOSTICS: "true" })) {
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
      auth() { return { async verifyIdToken(token) {
        if (token === "invalid") throw new Error("Invalid test token");
        return { ...identity, email_verified: token !== "unverified" };
      } }; },
    });
    replace("passport", { use() {}, serializeUser() {}, deserializeUser() {}, authenticate() { return () => {}; } });
    replace("passport-discord", { Strategy: class {
      constructor(options, verify) { discordVerify = verify; }
    } });
    reload("../modules/fingerprintBan");
    reload("../modules/fingerprintDiagnostics");
    reload("../modules/fingerprintLogin");
    reload("../modules/accountLinkage");
    reload("../routes/utils");
    const originalRequire = Module.prototype.require;
    Module.prototype.require = function (name) {
      if (name === "../parity-firebase-fixture.json") return {};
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
  async function login({ token = "valid", fingerprint = fp, complete = true } = {}) {
    const req = { body: { idToken: token, fingerprint }, session: {}, headers: { "x-forwarded-for": "198.51.100.20" }, connection: {} };
    const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, send(value) { this.body = value; return this; }, sendStatus(code) { this.statusCode = code; return this; } };
    await handler(req, res);
    if (res.body?.signupToken && complete) {
      req.body = { signupToken: res.body.signupToken, name: "NewPlayer" };
      await handler(req, res);
    }
    return { req, res };
  }

  it("requires a chosen name before creating an account or signing in", async function () {
    const { req, res } = await login({ complete: false });
    assert.equal(await models.User.countDocuments(), 0);
    assert.equal(req.session.user, undefined);
    assert.ok(res.body.signupToken);
    req.body = { signupToken: res.body.signupToken, name: " NightOwl " };
    await handler(req, res);
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ id: req.session.user.id });
    assert.equal(user.name, "NightOwl");
    assert.equal(user.nameChanged, true);
    assert.equal(req.session.pendingSignup, undefined);
  });

  it("requires a chosen name even when Discord supplies a display name", async function () {
    const req = { session: {}, headers: {}, connection: { remoteAddress: "198.51.100.20" } };
    const res = { send() {} };
    const profile = { id: "d-1", email: identity.email, username: "discord", global_name: "DiscordName" };
    const result = await new Promise((resolve, reject) => {
      discordVerify(req, "access", "refresh", profile, (err, value) => err ? reject(err) : resolve(value));
    });
    assert.ok(result.signupToken);
    assert.equal(await models.User.countDocuments(), 0);
    req.body = { signupToken: result.signupToken, name: "ChosenName" };
    await handler(req, res);
    const user = await models.User.findOne({ discordId: profile.id });
    assert.equal(user.name, "ChosenName");
    assert.equal(user.discordName, profile.global_name);
  });

  it("does not complete a stale signup against an existing account", async function () {
    const { req, res } = await login({ complete: false });
    await account();
    req.body = { signupToken: res.body.signupToken, name: "NotAnUpdate" };
    await handler(req, res);
    assert.equal(res.statusCode, 403);
    assert.equal(req.session.user, undefined);
  });

  it("keeps invalid and taken names pending and rejects stale signup tokens", async function () {
    await models.User.create({ id: "other", name: "Taken", email: ["other@example.test"] });
    const { req, res } = await login({ complete: false });
    const { signupToken } = res.body;
    for (const name of ["   ", "abc", "a".repeat(21), "bad_-name", "bad name", "TAKEN", {}]) {
      req.body = { signupToken, name };
      await handler(req, res);
      assert.equal(res.statusCode, 422);
      assert.ok(res.body.nameError);
    }
    req.body = { signupToken: "wrong", name: "NightOwl" };
    await handler(req, res);
    assert.equal(res.statusCode, 403);
    req.session.pendingSignup.expires = Date.now() - 1;
    req.body.signupToken = signupToken;
    await handler(req, res);
    assert.equal(res.statusCode, 403);
    assert.equal(req.session.user, undefined);
    assert.equal(await models.User.countDocuments(), 1);
  });

  [false, true].forEach((deleted) => {
    it(`records normalized device evidence for a denied ${deleted ? "deleted banned" : "banned"} login without creating a session`, async function () {
      await account({ banned: true, deleted });
      await models.Ban.create({ id: "site-ban", userId: "login-user", type: "site", expires: 0 });
      const { req, res } = await login({ fingerprint: { platform: " web ", stable: " auth-device ", unstable: " exact " } });
      assert.equal(res.statusCode, 403);
      assert.equal(req.session.user, undefined);
      assert.equal(JSON.parse(res.body).siteBanned, true);
      const user = await models.User.findOne({ id: "login-user" }).lean();
      assert.deepEqual(user.ip, ["198.51.100.20"]);
      assert.deepEqual(user.fingerprints, [fp]);
    });
  });

  it("retains historical prints and de-duplicates successful returning-login prints", async function () {
    const historic = { ...fp, stable: "old-device" };
    await account({ fingerprints: [historic] });
    for (let attempt = 0; attempt < 2; attempt++) {
      const { req, res } = await login();
      assert.equal(res.statusCode, 200);
      assert.equal(req.session.user.id, "login-user");
    }
    assert.deepEqual((await models.User.findOne({ id: "login-user" }).lean()).fingerprints, [historic, fp]);
  });

  it("ignores malformed client-supplied print operators on a denied banned login", async function () {
    await account({ banned: true, fingerprints: [fp] });
    const { req, res } = await login({ fingerprint: { platform: "web", stable: { $regex: ".*" }, unstable: "" } });
    assert.equal(res.statusCode, 403);
    assert.equal(req.session.user, undefined);
    assert.deepEqual((await models.User.findOne({ id: "login-user" }).lean()).fingerprints, [fp]);
  });

  ["invalid", "unverified", "uid-mismatch"].forEach((rejection) => {
    it(`does not record fingerprints or establish a session for ${rejection} authentication`, async function () {
      await account();
      if (rejection === "uid-mismatch") identity.uid = "different-uid";
      const { req, res } = await login({ token: rejection === "uid-mismatch" ? "valid" : rejection });
      assert.equal(res.statusCode, 403);
      assert.equal(req.session.user, undefined);
      assert.deepEqual((await models.User.findOne({ id: "login-user" }).lean()).fingerprints, []);
    });
  });

  async function gameBannedDevice({ fingerprints = [fp], ban = {} } = {}) {
    await models.User.create({ id: "game-banned", name: "game-banned", email: ["other@example.test"], fingerprints });
    await models.Ban.create({ id: "game-ban", userId: "game-banned", type: "game", permissions: ["playGame"], expires: 0, ...ban });
  }

  for (const [description, expiry] of [["a permanent", () => 0], ["an unexpired", () => Date.now() + 60000]]) {
    it(`blocks signup on a full device match to ${description} game ban`, async function () {
      await gameBannedDevice({ ban: { expires: expiry() } });
      const { req, res } = await login();
      assert.equal(res.statusCode, 403);
      assert.deepEqual(JSON.parse(res.body), { signupBlocked: true });
      assert.equal(req.session.user, undefined);
      assert.equal(await models.User.countDocuments({ email: identity.email }), 0);
    });
  }

  for (const [description, fingerprints, fingerprint] of [
    ["stable-only match", [{ ...fp, unstable: "other" }], fp],
    ["match across different records", [{ ...fp, platform: "ios" }, { ...fp, unstable: "other" }], fp],
    ["match with no unstable component", [{ ...fp, unstable: "" }], { ...fp, unstable: "" }],
  ]) {
    it(`creates a restricted account for a ${description} to an active game ban`, async function () {
      await gameBannedDevice({ fingerprints });
      const { req, res } = await login({ fingerprint });
      assert.equal(res.statusCode, 200);
      const user = await models.User.findOne({ email: identity.email }).lean();
      assert.equal(req.session.user.id, user.id);
      assert.equal(user.flagged, true);
      assert.equal(await models.Ban.countDocuments({ userId: user.id, type: "ipFlag", permissions: "playGame" }), 1);
    });
  }

  for (const [description, device, ban, fingerprint] of [
    ["expired game ban", [fp], () => ({ expires: Date.now() - 60000 })],
    ["partial match to an expired game ban", [{ ...fp, unstable: "other" }], () => ({ expires: Date.now() - 60000 })],
    ["different platform", [{ ...fp, platform: "ios" }], () => ({})],
    ["chat ban", [fp], () => ({ type: "chat", permissions: ["publicChat"] })],
    ["automatic signup flag", [fp], () => ({ type: "ipFlag" })],
  ]) {
    it(`does not block or flag signup for a ${description}`, async function () {
      await gameBannedDevice({ fingerprints: device, ban: ban() });
      const { req, res } = await login({ fingerprint });
      assert.equal(res.statusCode, 200);
      const user = await models.User.findOne({ email: identity.email }).lean();
      assert.equal(req.session.user.id, user.id);
      assert.equal(user.flagged, false);
    });
  }

  it("does not block returning sign-in on an exact game-banned device match", async function () {
    await gameBannedDevice();
    await account();
    const { req, res } = await login();
    assert.equal(res.statusCode, 200);
    assert.equal(req.session.user.id, "login-user");
  });

  it("distinguishes absent signup evidence from a fingerprint seen at later sign-in", async function () {
    const signup = await login({ fingerprint: null });
    assert.equal(signup.res.statusCode, 200);
    assert.equal((await login()).res.statusCode, 200);
    const rows = await models.FingerprintDiagnostic.find({ userId: signup.req.session.user.id })
      .select("+checks").sort({ at: 1 }).lean();
    assert.deepEqual(rows.map((row) => [row.source, row.signal]), [["signup", "absent"], ["login", "present"]]);
    assert.equal(rows[0].checks.fingerprint, "not-run");
    assert.equal(rows[0].outcome, "allowed");
  });

  it("still blocks exact banned-device signup without creating an account", async function () {
    await models.User.create({ id: "banned", name: "banned", email: ["other@example.test"], banned: true, fingerprints: [fp] });
    const { req, res } = await login();
    assert.equal(res.statusCode, 403);
    assert.deepEqual(JSON.parse(res.body), { signupBlocked: true });
    assert.equal(req.session.user, undefined);
    assert.equal(await models.User.countDocuments({ email: identity.email }), 0);
  });

  it("still restricts rather than hard-blocks a stable-only banned-device signup", async function () {
    await models.User.create({ id: "banned", name: "banned", email: ["other@example.test"], banned: true, fingerprints: [{ ...fp, unstable: "other" }] });
    const { req, res } = await login();
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ email: identity.email }).lean();
    assert.equal(user.flagged, true);
    assert.equal(req.session.user.id, user.id);
    assert.deepEqual(user.fingerprints, [fp]);
    assert.equal(await models.Ban.countDocuments({ userId: user.id, type: "ipFlag" }), 1);
  });
});
