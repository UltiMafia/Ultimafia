const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const Module = require("node:module");
const schemas = require("../db/schemas");
const { createFingerprintMongo } = require("./helpers/fingerprintMongo");

describe("Firebase auth fingerprint evidence parity", function () {
  this.timeout(20000);
  let database, models, handler, identity, diagnostics, redisStub;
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
    for (const [name, value] of Object.entries({ NODE_ENV: "test", EMAIL_DOMAINS: '["example.test"]', FIREBASE_JSON_FILE: "parity-firebase-fixture.json", IP_API_IGNORE: "true", FINGERPRINT_DIAGNOSTICS: "true", FINGERPRINT_CORE_MATCHING: "true" })) {
      environment.set(name, process.env[name]);
      process.env[name] = value;
    }
    replace("../db/models", models);
    redisStub = { async hasPermission() { return true; }, async cacheUserPermissions() {} };
    replace("../modules/redis", redisStub);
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
    replace("passport-discord", { Strategy: class {} });
    reload("../modules/fingerprintBan");
    diagnostics = reload("../modules/fingerprintDiagnostics");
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
  async function login({ token = "valid", fingerprint = fp } = {}) {
    const req = { body: { idToken: token, fingerprint }, session: {}, headers: { "x-forwarded-for": "198.51.100.20" }, connection: {} };
    const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, send(value) { this.body = value; return this; }, sendStatus(code) { this.statusCode = code; return this; } };
    await handler(req, res);
    return { req, res };
  }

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

  async function siteBannedDevice({ fingerprints = [fp], banned = true } = {}) {
    await models.User.create({ id: "banned", name: "banned", email: ["other@example.test"], banned, fingerprints });
    await models.Ban.create({ id: "site-ban", userId: "banned", type: "site", expires: 0 });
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

  it("restricts returning sign-in on a new exact game-banned device match", async function () {
    await gameBannedDevice();
    await account();
    const { req, res } = await login();
    assert.equal(res.statusCode, 200);
    assert.equal(req.session.user.id, "login-user");
    const user = await models.User.findOne({ id: "login-user" }).lean();
    assert.equal(user.flagged, true);
    assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag", permissions: "playGame" }), 1);
    const rows = await models.FingerprintDiagnostic.find({ userId: "login-user", source: "login" }).select("+checks").lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].checks.fingerprint, "block");
    assert.equal(rows[0].outcome, "restricted");
  });

  it("restricts a returning account when a login device partially matches a banned account", async function () {
    await siteBannedDevice({ fingerprints: [{ ...fp, unstable: "other" }] });
    await account();
    const { req, res } = await login();
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ id: "login-user" }).lean();
    assert.equal(user.flagged, true);
    assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag", permissions: "playGame" }), 1);
    const rows = await models.FingerprintDiagnostic.find({ userId: "login-user", source: "login" }).select("+checks").lean();
    assert.equal(rows[0].checks.fingerprint, "restrict");
    assert.equal(rows[0].outcome, "restricted");
  });

  it("does not re-restrict a returning account that staff whitelisted", async function () {
    await siteBannedDevice({ fingerprints: [{ ...fp, unstable: "other" }] });
    await account({ fingerprints: [fp] });
    await models.ModAction.create({ id: "w1", modId: "mod", name: "Whitelist", args: ["login-user"], date: Date.now() });
    const { req, res } = await login();
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ id: "login-user" }).lean();
    assert.equal(user.flagged, false);
    assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 0);
    const rows = await models.FingerprintDiagnostic.find({ userId: "login-user", source: "login" }).select("+checks").lean();
    assert.equal(rows[0].checks.fingerprint, "restrict");
    assert.equal(rows[0].checks.review, "whitelisted");
    assert.equal(rows[0].outcome, "allowed");
  });

  it("does not duplicate the login restriction or notification on repeated matched logins", async function () {
    await gameBannedDevice();
    await account();
    await login();
    await login();
    const user = await models.User.findOne({ id: "login-user" }).lean();
    assert.equal(user.flagged, true);
    assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 1);
    assert.equal(await models.Notification.countDocuments({ user: "login-user" }), 1);
    const rows = await models.FingerprintDiagnostic.find({ userId: "login-user", source: "login" }).sort({ at: 1 }).select("+checks").lean();
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((row) => row.outcome), ["restricted", "restricted"]);
    assert.deepEqual(rows.map((row) => row.checks.fingerprint), ["block", "block"]);
  });

  it("blocks a returning login when only the canvas component changed", async function () {
    const mk = (canvas) => {
      const stable = JSON.stringify({
        platform: "Win32", hardwareConcurrency: 8, fonts: ["Arial"], canvas,
        webgl: null, screenSize: [1920, 1080], navigatorKeyCount: 72,
      });
      const unstable = JSON.stringify({
        userAgent: "test", timeZone: "UTC", timezoneOffset: 0, language: "en", languages: ["en"],
      });
      const hash = (value) => "v2:" + createHash("sha256").update(value).digest("hex");
      return {
        platform: "web",
        stable: hash(stable),
        unstable: hash(unstable),
        components: { version: "web-v2", stable, unstable },
      };
    };
    const oldRaw = mk("data:image/png;base64,AA==");
    const newRaw = mk("data:image/png;base64,BB==");
    const oldFp = { platform: "web", stable: oldRaw.stable, unstable: oldRaw.unstable };
    const oldCore = diagnostics.inspectComponents(oldRaw.components, oldFp).coreDigest;
    assert.match(oldCore, /^[0-9a-f]{64}$/);
    await models.User.create({
      id: "banned", name: "banned", email: ["other@example.test"], banned: true,
      fingerprints: [{ platform: "web", stable: oldRaw.stable, unstable: oldRaw.unstable, coreDigest: oldCore }],
    });
    await models.Ban.create({ id: "site-ban", userId: "banned", type: "site", permissions: ["signIn"], expires: 0 });
    await account();
    const { req, res } = await login({ fingerprint: newRaw });
    assert.equal(res.statusCode, 200);
    assert.notEqual(newRaw.stable, oldRaw.stable);
    const user = await models.User.findOne({ id: "login-user" }).lean();
    assert.equal(user.flagged, true);
    assert.match(user.fingerprints[0].coreDigest, /^[0-9a-f]{64}$/);
    const rows = await models.FingerprintDiagnostic.find({ userId: "login-user", source: "login" }).select("+checks").lean();
    assert.equal(rows[0].checks.fingerprint, "block");
    assert.equal(rows[0].outcome, "restricted");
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
    await siteBannedDevice({ fingerprints: [fp] });
    const { req, res } = await login();
    assert.equal(res.statusCode, 403);
    assert.deepEqual(JSON.parse(res.body), { signupBlocked: true });
    assert.equal(req.session.user, undefined);
    assert.equal(await models.User.countDocuments({ email: identity.email }), 0);
  });

  it("still restricts rather than hard-blocks a stable-only banned-device signup", async function () {
    await siteBannedDevice({ fingerprints: [{ ...fp, unstable: "other" }] });
    const { req, res } = await login();
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ email: identity.email }).lean();
    assert.equal(user.flagged, true);
    assert.equal(req.session.user.id, user.id);
    assert.deepEqual(user.fingerprints, [fp]);
    assert.equal(await models.Ban.countDocuments({ userId: user.id, type: "ipFlag" }), 1);
  });

  it("does not escalate the signing-in account's own temporary game ban", async function () {
    await account({ fingerprints: [fp] });
    await models.Ban.create({
      id: "own-game-ban", userId: "login-user", type: "game",
      permissions: ["playGame"], expires: Date.now() + 60000,
    });
    const { res } = await login();
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ id: "login-user" }).lean();
    assert.equal(user.flagged, false);
    assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 0);
    assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "game", permissions: "playGame" }), 1);
    const rows = await models.FingerprintDiagnostic.find({ userId: "login-user", source: "login" }).select("+checks").lean();
    assert.equal(rows[0].checks.fingerprint, "no-match");
    assert.equal(rows[0].outcome, "allowed");
  });

  it("ignores a stale banned flag whose site ban expired", async function () {
    await models.User.create({
      id: "banned", name: "banned", email: ["other@example.test"], banned: true,
      fingerprints: [{ ...fp, unstable: "other" }],
    });
    await models.Ban.create({
      id: "expired-site-ban", userId: "banned", type: "site",
      permissions: ["signIn"], expires: Date.now() - 60000,
    });
    await account();
    const { res } = await login();
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ id: "login-user" }).lean();
    assert.equal(user.flagged, false);
    assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 0);
  });

  it("matches an active site ban even when the banned flag is false", async function () {
    await siteBannedDevice({ banned: false });
    await account();
    const { res } = await login();
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ id: "login-user" }).lean();
    assert.equal(user.flagged, true);
    assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 1);
    const rows = await models.FingerprintDiagnostic.find({ userId: "login-user", source: "login" }).select("+checks").lean();
    assert.equal(rows[0].checks.fingerprint, "block");
    assert.equal(rows[0].outcome, "restricted");
  });

  it("creates one restriction and notification for concurrent matched logins", async function () {
    await gameBannedDevice();
    await account();
    await Promise.all([login(), login()]);
    const user = await models.User.findOne({ id: "login-user" }).lean();
    assert.equal(user.flagged, true);
    assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 1);
    assert.equal(await models.Notification.countDocuments({ user: "login-user" }), 1);
  });

  it("retries the restriction on the next login after a ban write failure", async function () {
    await gameBannedDevice();
    await account();
    const originalCreate = models.Ban.create;
    let fail = true;
    models.Ban.create = async function (...args) {
      if (fail) {
        fail = false;
        throw new Error("ban write failed");
      }
      return originalCreate.apply(models.Ban, args);
    };
    try {
      await login();
      let user = await models.User.findOne({ id: "login-user" }).lean();
      assert.equal(user.flagged, false);
      assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 0);
      const second = await login();
      assert.equal(second.res.statusCode, 200);
      user = await models.User.findOne({ id: "login-user" }).lean();
      assert.equal(user.flagged, true);
      assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 1);
      assert.equal(await models.Notification.countDocuments({ user: "login-user" }), 1);
    } finally {
      models.Ban.create = originalCreate;
    }
  });

  it("repairs an already flagged account that has no active ipFlag ban", async function () {
    await gameBannedDevice();
    await account({ flagged: true });
    const { res } = await login();
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ id: "login-user" }).lean();
    assert.equal(user.flagged, true);
    assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 1);
    assert.equal(await models.Notification.countDocuments({ user: "login-user" }), 1);
  });

  it("re-runs the permission refresh after a post-save refresh failure", async function () {
    await gameBannedDevice();
    await account();
    const originalRefresh = redisStub.cacheUserPermissions;
    let calls = 0;
    let fail = true;
    redisStub.cacheUserPermissions = async function (...args) {
      calls++;
      if (fail) {
        fail = false;
        throw new Error("refresh failed");
      }
      return originalRefresh.apply(this, args);
    };
    try {
      await login();
      let user = await models.User.findOne({ id: "login-user" }).lean();
      assert.equal(user.flagged, true);
      assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 1);
      assert.equal(await models.Notification.countDocuments({ user: "login-user" }), 0);
      assert.equal(calls, 1);
      const second = await login();
      assert.equal(second.res.statusCode, 200);
      user = await models.User.findOne({ id: "login-user" }).lean();
      assert.equal(user.flagged, true);
      assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 1);
      assert.equal(await models.Notification.countDocuments({ user: "login-user" }), 1);
      assert.equal(calls, 2);
    } finally {
      redisStub.cacheUserPermissions = originalRefresh;
    }
  });

  it("reconciles an existing ipFlag restriction on a login without a fingerprint", async function () {
    await gameBannedDevice();
    await account();
    const originalRefresh = redisStub.cacheUserPermissions;
    let calls = 0;
    let fail = true;
    redisStub.cacheUserPermissions = async function (...args) {
      calls++;
      if (fail) {
        fail = false;
        throw new Error("refresh failed");
      }
      return originalRefresh.apply(this, args);
    };
    try {
      await login();
      assert.equal(calls, 1);
      const next = await login({ fingerprint: null });
      assert.equal(next.res.statusCode, 200);
      assert.equal(calls, 2);
      assert.equal(await models.Notification.countDocuments({ user: "login-user" }), 1);
      const rows = await models.FingerprintDiagnostic.find({ userId: "login-user", source: "login" }).lean();
      assert.equal(rows.length, 1);
    } finally {
      redisStub.cacheUserPermissions = originalRefresh;
    }
  });

  it("repairs a failed flagged update and delivers the notice on the next login", async function () {
    await gameBannedDevice();
    await account();
    const originalUpdate = models.User.updateOne;
    let fail = true;
    models.User.updateOne = function (...args) {
      if (fail && args[1] && args[1].$set && args[1].$set.flagged === true) {
        fail = false;
        return Promise.reject(new Error("flag update failed"));
      }
      return originalUpdate.apply(this, args);
    };
    try {
      await login();
      let user = await models.User.findOne({ id: "login-user" }).lean();
      assert.equal(user.flagged, false);
      assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 1);
      assert.equal(await models.Notification.countDocuments({ user: "login-user" }), 0);
      const second = await login({ fingerprint: null });
      assert.equal(second.res.statusCode, 200);
      user = await models.User.findOne({ id: "login-user" }).lean();
      assert.equal(user.flagged, true);
      assert.equal(await models.Notification.countDocuments({ user: "login-user" }), 1);
      assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 1);
    } finally {
      models.User.updateOne = originalUpdate;
    }
  });

  it("retries a failed notification on the next login without duplicating the restriction", async function () {
    await gameBannedDevice();
    await account();
    const utils = require("../routes/utils");
    const originalNotice = utils.createNotification;
    let calls = 0;
    utils.createNotification = async function (...args) {
      calls++;
      if (calls === 1) throw new Error("notice failed");
      return originalNotice.apply(this, args);
    };
    try {
      await login();
      assert.equal(calls, 1);
      assert.equal(await models.Notification.countDocuments({ user: "login-user" }), 0);
      const ban = await models.Ban.findOne({ userId: "login-user", type: "ipFlag" }).lean();
      assert.ok(ban.flagAlertAt);
      const second = await login();
      assert.equal(second.res.statusCode, 200);
      assert.equal(calls, 2);
      assert.equal(await models.Notification.countDocuments({ user: "login-user" }), 1);
      assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 1);
    } finally {
      utils.createNotification = originalNotice;
    }
  });

  it("blocks signup on an active bannedUser signIn ban", async function () {
    await models.User.create({
      id: "banned", name: "banned", email: ["other@example.test"], banned: true, fingerprints: [fp],
    });
    await models.Ban.create({
      id: "banned-user-ban", userId: "banned", type: "bannedUser",
      permissions: ["signIn"], expires: 0,
    });
    const { req, res } = await login();
    assert.equal(res.statusCode, 403);
    assert.deepEqual(JSON.parse(res.body), { signupBlocked: true });
    assert.equal(req.session.user, undefined);
    assert.equal(await models.User.countDocuments({ email: identity.email }), 0);
  });

  it("retries a failed ban write without a fingerprint on the next login", async function () {
    await gameBannedDevice();
    await account();
    const originalCreate = models.Ban.create;
    let fail = true;
    models.Ban.create = async function (...args) {
      if (fail) {
        fail = false;
        throw new Error("ban write failed");
      }
      return originalCreate.apply(models.Ban, args);
    };
    try {
      await login();
      assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 0);
      assert.equal(await models.SuspiciousFlag.countDocuments({ _id: "login-user" }), 1);
      const second = await login({ fingerprint: null });
      assert.equal(second.res.statusCode, 200);
      assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 1);
      assert.equal(await models.Notification.countDocuments({ user: "login-user" }), 1);
    } finally {
      models.Ban.create = originalCreate;
    }
  });

  it("recovers a pending restriction claim even on a login without a fingerprint", async function () {
    await account();
    await models.SuspiciousFlag.create({ _id: "login-user", createdAt: Date.now() });
    const { res } = await login({ fingerprint: null });
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ id: "login-user" }).lean();
    assert.equal(user.flagged, true);
    assert.equal(await models.Ban.countDocuments({ userId: "login-user", type: "ipFlag" }), 1);
    assert.equal(await models.Notification.countDocuments({ user: "login-user" }), 1);
  });

  it("does not duplicate a notice already sent for an existing restriction", async function () {
    await account({ flagged: true });
    await models.Ban.create({
      id: "existing-flag", userId: "login-user", type: "ipFlag", expires: 0,
      permissions: ["playGame"], auto: true, flagNoticeAt: Date.now(), flagAlertAt: Date.now(),
    });
    const { res } = await login({ fingerprint: null });
    assert.equal(res.statusCode, 200);
    assert.equal(await models.Notification.countDocuments({ user: "login-user" }), 0);
  });

  it("suppresses a duplicate notice for a legacy random-id restriction without markers", async function () {
    await account({ flagged: true });
    const legacyBan = await models.Ban.create({
      id: "legacy-flag", userId: "login-user", type: "ipFlag", expires: 0,
      permissions: ["playGame"], auto: true, createdAt: Date.now(),
    });
    const { res } = await login({ fingerprint: null });
    assert.equal(res.statusCode, 200);
    assert.equal(await models.Notification.countDocuments({ user: "login-user" }), 0);
    const updated = await models.Ban.findById(legacyBan._id).lean();
    assert.ok(updated.flagNoticeAt);
  });

  it("creates one account, ban and notice for concurrent first sign-ups", async function () {
    await gameBannedDevice({ fingerprints: [{ ...fp, unstable: "other" }] });
    const results = await Promise.all([login(), login()]);
    results.forEach(({ res }) => assert.equal(res.statusCode, 200));
    const users = await models.User.find({ email: identity.email }).lean();
    assert.equal(users.length, 1);
    assert.equal(await models.Ban.countDocuments({ userId: users[0].id, type: "ipFlag" }), 1);
    assert.equal(await models.Notification.countDocuments({ user: users[0].id }), 1);
  });
});
