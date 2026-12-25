const assert = require("node:assert/strict");
const Module = require("node:module");
const { createHash } = require("node:crypto");
const schemas = require("../db/schemas");
const { createFingerprintMongo } = require("./helpers/fingerprintMongo");

describe("Firebase auth fingerprint evidence parity", function () {
  this.timeout(20000);
  let database, models, handler, discordPrepare, discordStart, discordCallback, identity, discordVerify, rename, syncEmail, diagnostics;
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
    models.FingerprintDiagnostic = models.User.db.model("FingerprintDiagnostic", schemas.FingerprintDiagnostic);
    for (const [name, value] of Object.entries({ NODE_ENV: "test", EMAIL_DOMAINS: '["example.test"]', FIREBASE_JSON_FILE: "parity-firebase-fixture.json", IP_API_IGNORE: "true", FINGERPRINT_DIAGNOSTICS: "true" })) {
      environment.set(name, process.env[name]);
      process.env[name] = value;
    }
    replace("../db/models", models);
    replace("../modules/redis", {
      async hasPermission() { return true; }, async cacheUserPermissions() {},
      async getUserItemsOwned() { return { nameChange: 1 }; }, async cacheUserInfo() {},
    });
    replace("../lib/StockMarket", {});
    replace("../modules/skillRating", {});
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
    replace("passport", {
      use() {}, serializeUser() {}, deserializeUser() {},
      authenticate(_strategy, options, callback) {
        if (!callback) return (req, res) => { res.oauthState = options.state; };
        return (req, res) => discordVerify(req, null, null, req.discordProfile,
          (err, user, info) => callback(err, user, info));
      },
    });
    replace("passport-discord", { Strategy: class {
      constructor(options, verify) { discordVerify = verify; }
    } });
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
      const userRouter = reload("../routes/user");
      const post = (path) => userRouter.stack.find((layer) => layer.route?.path === path && layer.route.methods.post).route.stack[0].handle;
      rename = post("/name");
      syncEmail = post("/account/email/sync");
      const router = reload("../routes/auth");
      const postHandler = (path) => router.stack.find((layer) => layer.route && layer.route.path === path && layer.route.methods.post)?.route.stack[0].handle;
      handler = postHandler("/");
      discordPrepare = postHandler("/discord/fingerprint");
      const getHandler = (path) => router.stack.find((layer) => layer.route?.path === path && layer.route.methods.get).route.stack[0].handle;
      discordStart = getHandler("/discord");
      discordCallback = getHandler("/discord/redirect");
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
  async function login({ token = "valid", fingerprint = fp, complete = true, ip = "198.51.100.20" } = {}) {
    const req = { body: { idToken: token, fingerprint }, session: {}, headers: { "x-forwarded-for": ip }, connection: {} };
    const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, send(value) { this.body = value; return this; }, sendStatus(code) { this.statusCode = code; return this; } };
    await handler(req, res);
    if (res.body?.signupToken && complete) {
      req.body = { signupToken: res.body.signupToken, name: "NewPlayer" };
      await handler(req, res);
    }
    return { req, res };
  }

  function componentFingerprint({ canvas = "data:image/png;base64,AA==", userAgent = "test-agent", timeZone = "UTC", language = "en", fonts = ["Arial"] } = {}) {
    const stable = JSON.stringify({ platform: "Win32", hardwareConcurrency: 8, fonts, canvas, webgl: null, screenSize: [1920, 1080], navigatorKeyCount: 72 });
    const unstable = JSON.stringify({ userAgent, timeZone, timezoneOffset: 0, language, languages: [language] });
    const hash = (value) => "v2:" + createHash("sha256").update(value).digest("hex");
    return { platform: "web", stable: hash(stable), unstable: hash(unstable), components: { version: "web-v2", stable, unstable } };
  }

  async function finish({ req, res }, name, ip) {
    // Concurrent requests have independent snapshots of the session store.
    req = { ...req, session: structuredClone(req.session), body: { signupToken: res.body.signupToken, name } };
    if (ip) req.connection = { remoteAddress: ip };
    res = { ...res, body: null };
    await handler(req, res);
    return { req, res };
  }

  // Complete a competing write after all the first request's checks but before
  // its insert. No scheduling assumptions or sleeps.
  async function raceSignup(first, competingWrite) {
    const save = models.User.prototype.save;
    let winner;
    models.User.prototype.save = async function (...args) {
      models.User.prototype.save = save;
      winner = await competingWrite();
      return save.apply(this, args);
    };
    try {
      const loser = await finish(first, "NightOwl");
      assert.equal(winner.res.statusCode, 200);
      assert.equal(await models.User.countDocuments(), 1);
      assert.equal(loser.req.session.user, undefined);
      return loser;
    } finally {
      models.User.prototype.save = save;
    }
  }

  for (const collision of ["same token", "same UID", "same email", "same username"]) {
    it(`fences concurrent signups with the ${collision}`, async function () {
      const first = await login({ complete: false });
      if (collision !== "same UID") identity.uid = "second-uid";
      if (collision !== "same email") identity.email = "second@example.test";
      else identity.email = identity.email.toUpperCase();
      const second = collision === "same token" ? first : await login({ complete: false });
      const nameConflict = collision === "same username";
      const loser = await raceSignup(first, () => finish(second, nameConflict ? "nightowl" : "OtherName"));
      assert.equal(loser.res.statusCode, nameConflict ? 422 : 403);
      if (nameConflict) {
        assert.ok(loser.res.body.nameError);
        assert.ok(loser.req.session.pendingSignup);
      }
    });
  }

  for (const stage of ["stale lookup", "duplicate insert"]) {
    it(`preserves the shared cookie's winning session after a ${stage}`, async function () {
      const session = require("express-session");
      const MongoStore = require("connect-mongo")(session);
      const app = require("express")();
      app.use(require("express").json(), session({
        secret: "signup-test", resave: false, saveUninitialized: false,
        store: new MongoStore({ mongooseConnection: models.User.db, collection: models.Session.collection.name,
          ttl: 14 * 86400, touchAfter: 86400, stringify: false }),
      }));
      app.post("/", handler);
      app.get("/", (req, res) => res.json({ id: req.session.user?.id }));
      const server = app.listen(0, "127.0.0.1");
      await require("node:events").once(server, "listening");
      const url = `http://127.0.0.1:${server.address().port}/`;
      const post = (body, cookie = "") => fetch(url, {
        method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body),
      });
      const [target, key] = stage === "stale lookup" ? [models.User.collection, "findOne"] : [models.User.prototype, "save"];
      const original = target[key];
      try {
        const start = await post({ idToken: "valid" });
        const cookie = start.headers.get("set-cookie").split(";")[0];
        const { signupToken } = await start.json();
        let winner;
        // Finish the other request, including the session store write, first.
        target[key] = async function (...args) {
          target[key] = original;
          winner = await post({ signupToken, name: "Winner" }, cookie);
          return original.apply(this, args);
        };
        const loser = await post({ signupToken, name: "Loser" }, cookie);
        assert.equal(winner.status, 200);
        assert.equal(loser.status, 403);
        const saved = await fetch(url, { headers: { cookie } });
        assert.equal((await saved.json()).id, (await models.User.findOne({ name: "Winner" })).id);
      } finally {
        target[key] = original;
        await new Promise((resolve) => server.close(resolve));
      }
    });
  }

  it("returns the authenticated session and CSRF when pending cleanup fails", async function () {
    const start = await login({ complete: false });
    const remove = models.PendingSignup.deleteOne;
    let attempted = false;
    try {
      models.PendingSignup.deleteOne = async () => {
        attempted = true;
        throw new Error("Temporary cleanup failure");
      };
      const { req, res } = await finish(start, "NightOwl");
      assert.ok(attempted);
      assert.equal(res.statusCode, 200);
      assert.ok(res.body.csrf);
      assert.equal(res.body.csrf, req.session.user.csrf);
      assert.equal(req.session.pendingSignup, undefined);
      assert.equal(await models.User.countDocuments(), 1);
    } finally {
      models.PendingSignup.deleteOne = remove;
    }
  });

  for (const mode of ["automatic", "explicit"]) {
    it(`rejects ${mode} sync to a case variant of another user's retained email`, async function () {
      await account({ id: "owner", email: ["new@example.test", "CaseOld@example.test"] });
      await account({ id: "other", fbUid: "other-uid", email: ["other@example.test"] });
      identity = { uid: "other-uid", email: "caseold@example.test" };
      if (mode === "automatic") {
        const { req, res } = await login();
        assert.equal(res.statusCode, 403);
        assert.equal(req.session.user, undefined);
      } else {
        const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, send() {} };
        await syncEmail({ session: { user: { id: "other" } }, body: { idToken: "valid" } }, res);
        assert.equal(res.statusCode, 422);
      }
      const other = await models.User.findOne({ id: "other" }).lean();
      assert.deepEqual(other.email, ["other@example.test"]);
    });

    it(`allows ${mode} primary email updates with a shared legacy secondary address`, async function () {
      for (const id of ["one", "two"]) {
        const old = `${id}-old@example.test`;
        await account({ id, fbUid: id, email: [old, "shared@example.test"] });
        identity = { uid: id, email: `${id}@example.test` };
        if (mode === "automatic") {
          assert.equal((await login()).res.statusCode, 200);
        } else {
          const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, send() {} };
          await syncEmail({ session: { user: { id } }, body: { idToken: "valid", oldEmail: old } }, res);
          assert.equal(res.statusCode, 200);
        }
        const user = await models.User.findOne({ id }).select("+primaryEmailClaim").lean();
        assert.equal(user.primaryEmailClaim, identity.email);
        assert.equal(user.email[0], identity.email);
        assert.ok(user.email.includes("shared@example.test"));
      }
    });
  }

  it("fences a concurrent paid rename against signup, including case variants", async function () {
    const first = await login({ complete: false });
    await account({ email: ["other@example.test"], fbUid: "other", itemsOwned: { nameChange: 1 } });
    const loser = await raceSignup(first, async () => {
      const res = { ...first.res, statusCode: null };
      await rename({ session: { user: { id: "login-user" } }, body: { name: "nightowl" } }, res);
      return { res };
    });
    assert.equal(loser.res.statusCode, 422);
    assert.equal((await models.User.findOne({ id: "login-user" })).name, "nightowl");
  });

  it("does not spend a name change when signup wins the race", async function () {
    const first = await login({ complete: false });
    await account({ email: ["other@example.test"], fbUid: "other", itemsOwned: { nameChange: 1 } });
    const collection = models.User.collection;
    const update = collection.updateOne;
    let signup;
    collection.updateOne = async function (...args) {
      collection.updateOne = update;
      signup = await finish(first, "NightOwl");
      return update.apply(this, args);
    };
    const res = { ...first.res, statusCode: null };
    try {
      await rename({ session: { user: { id: "login-user" } }, body: { name: "nightowl" } }, res);
    } finally {
      collection.updateOne = update;
    }
    assert.equal(signup.res.statusCode, 200);
    assert.equal(res.statusCode, 409);
    const user = await models.User.findOne({ id: "login-user" }).lean();
    assert.equal(user.name, "login");
    assert.equal(user.itemsOwned.nameChange, 1);
  });

  async function discord(email = identity.email) {
    const req = { session: {}, headers: {}, connection: { remoteAddress: "198.51.100.20" } };
    const profile = { id: "d-1", email, username: "discord", global_name: "DiscordName" };
    const result = await new Promise((resolve, reject) => {
      discordVerify(req, "fixture-access", "fixture-refresh", { ...profile, extra: "private-profile" }, (err, value) => err ? reject(err) : resolve(value));
    });
    const res = { body: result, statusCode: 200, status(code) { this.statusCode = code; return this; }, send(value) { this.body = value; } };
    return { req, res, profile };
  }

  it("refuses a pending Discord identity linked under another email", async function () {
    const first = await discord();
    await account({ email: ["other@example.test"], discordId: first.profile.id });
    const { req, res } = await finish(first, "NightOwl");
    assert.equal(res.statusCode, 403);
    assert.equal(req.session.user, undefined);
    assert.equal(await models.User.countDocuments({ discordId: first.profile.id }), 1);
  });

  it("fences a Discord link after the last signup check", async function () {
    const first = await discord();
    await account({ email: ["other@example.test"] });
    const loser = await raceSignup(first, () => discord("other@example.test"));
    assert.equal(loser.res.statusCode, 403);
    assert.equal((await models.User.findOne({ discordId: first.profile.id })).id, "login-user");
  });

  for (const [initial, completion] of [
    ["172.56.104.1", "198.51.100.21"],
    ["198.51.100.21", "172.56.104.1"],
  ]) {
    it(`keeps both addresses and restricts a blocked range across ${initial} to ${completion}`, async function () {
      const first = await login({ ip: initial, complete: false });
      const { req, res } = await finish(first, "NightOwl", completion);
      assert.equal(res.statusCode, 200);
      const user = await models.User.findOne({ id: req.session.user.id }).lean();
      assert.equal(user.flagged, true);
      assert.deepEqual(user.ip, [initial, completion]);
      assert.equal(await models.Ban.countDocuments({ userId: user.id, type: "ipFlag" }), 1);
    });
  }

  for (const ip of ["198.51.100.20", "198.51.100.21"]) {
    it(`rechecks banned IP ${ip} after the form opens`, async function () {
      const first = await login({ complete: false });
      await account({ fbUid: "other", email: ["other@example.test"], ip: [ip], banned: true });
      const { req, res } = await finish(first, "NightOwl", "198.51.100.21");
      assert.equal(res.statusCode, 403);
      assert.equal(req.session.user, undefined);
      assert.equal(await models.User.countDocuments(), 1);
    });
  }

  it("restricts a signup sharing only its initial IP with a flagged account", async function () {
    const first = await login({ complete: false });
    await account({ fbUid: "other", email: ["other@example.test"], ip: ["198.51.100.20"], flagged: true });
    const { req } = await finish(first, "NightOwl", "198.51.100.21");
    assert.ok(await models.Ban.exists({ userId: req.session.user.id, type: "ipFlag" }));
  });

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
    const first = await discord();
    assert.ok(first.res.body.signupToken);
    assert.doesNotMatch(JSON.stringify(first.req.session), /discord|fixture-access|fixture-refresh|private-profile/);
    assert.doesNotMatch(JSON.stringify(await models.PendingSignup.findOne()), /fixture-access|fixture-refresh|private-profile/);
    assert.equal(await models.User.countDocuments(), 0);
    await finish(first, "ChosenName");
    const user = await models.User.findOne({ discordId: first.profile.id });
    assert.equal(user.name, "ChosenName");
    assert.equal(user.discordName, first.profile.global_name);
  });

  it("does not complete a stale signup against an existing account", async function () {
    const { req, res } = await login({ complete: false });
    await account();
    req.body = { signupToken: res.body.signupToken, name: "NotAnUpdate" };
    await handler(req, res);
    assert.equal(res.statusCode, 403);
    assert.equal(req.session.user, undefined);
    assert.equal(await models.PendingSignup.countDocuments(), 0);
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
    await models.PendingSignup.updateOne({}, { $set: { expiresAt: new Date(Date.now() - 1) } });
    req.body.signupToken = signupToken;
    await handler(req, res);
    assert.equal(res.statusCode, 403);
    assert.equal(await models.PendingSignup.countDocuments(), 0);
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

  it("creates a restricted account for a locale-bound core match to an active game ban", async function () {
    const reference = componentFingerprint({ canvas: "data:image/png;base64,AA==", userAgent: "reference-agent" });
    const candidate = componentFingerprint({ canvas: "data:image/png;base64,BB==", userAgent: "candidate-agent" });
    const referenceInfo = diagnostics.inspectComponents(reference.components, reference);
    const candidateInfo = diagnostics.inspectComponents(candidate.components, candidate);
    assert.equal(referenceInfo.componentStatus, "verified");
    assert.equal(candidateInfo.restrictDigest, referenceInfo.restrictDigest);
    assert.notEqual(reference.stable, candidate.stable);
    assert.notEqual(reference.unstable, candidate.unstable);
    await gameBannedDevice({
      fingerprints: [{
        platform: reference.platform,
        stable: reference.stable,
        unstable: reference.unstable,
        restrictDigest: referenceInfo.restrictDigest,
      }],
    });
    const { req, res } = await login({ fingerprint: candidate });
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ email: identity.email }).lean();
    assert.equal(req.session.user.id, user.id);
    assert.equal(user.flagged, true);
    assert.equal(await models.Ban.countDocuments({ userId: user.id, type: "ipFlag", permissions: "playGame" }), 1);
  });

  for (const [description, device, ban, fingerprint] of [
    ["expired game ban", [fp], () => ({ expires: Date.now() - 60000 })],
    ["partial match to an expired game ban", [{ ...fp, unstable: "other" }], () => ({ expires: Date.now() - 60000 })],
    ["different platform", [{ ...fp, platform: "ios" }], () => ({})],
    ["chat ban", [fp], () => ({ type: "chat", permissions: ["publicChat"] })],
    ["automatic signup flag", [fp], () => ({ type: "ipFlag" })],
    ["stable-only match without a digest", [{ ...fp, unstable: "other" }], () => ({}), fp],
    ["cross-record match without a digest", [{ ...fp, platform: "ios" }, { ...fp, unstable: "other" }], () => ({}), fp],
    ["match with no unstable component", [{ ...fp, unstable: "" }], () => ({}), { ...fp, unstable: "" }],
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

  it("expires abandoned signup evidence independently of the long-lived session", async function () {
    const before = Date.now();
    const first = await login({ complete: false });
    assert.doesNotMatch(JSON.stringify(first.req.session), /auth-device|login@example|diagnostic/);
    const pending = await models.PendingSignup.findOne().lean();
    const ttl = (await models.PendingSignup.collection.indexes()).find((index) => index.key.expiresAt);
    assert.equal(ttl.expireAfterSeconds, 0);
    assert.ok(pending.expiresAt.getTime() >= before + 15 * 60000);
    assert.ok(pending.expiresAt.getTime() <= Date.now() + 15 * 60000);
    const foreign = { ...first, req: { ...first.req, session: {} } };
    assert.equal((await finish(foreign, "NightOwl")).res.statusCode, 403);
    assert.equal((await finish(first, "abc")).res.statusCode, 422);
    assert.equal((await models.PendingSignup.findOne()).expiresAt.getTime(), pending.expiresAt.getTime());
    assert.equal((await finish(first, "NightOwl")).res.statusCode, 200);
    assert.equal(await models.PendingSignup.countDocuments(), 0);
  });

  it("discards pending evidence on a terminal device denial without saving a stale session", async function () {
    const first = await login({ complete: false });
    await gameBannedDevice();
    const { req, res } = await finish(first, "NightOwl");
    assert.equal(res.statusCode, 403);
    assert.deepEqual(req.session, first.req.session);
    assert.doesNotMatch(JSON.stringify(req.session), /auth-device|login@example|diagnostic/);
    assert.equal(await models.PendingSignup.countDocuments(), 0);
    await models.Ban.deleteMany({});
    assert.equal((await finish(first, "NightOwl")).res.statusCode, 403);
  });

  it("carries verified diagnostics through signup without retaining raw components", async function () {
    const canvas = "data:image/png;base64,AA==";
    const stable = JSON.stringify({ platform: "test", hardwareConcurrency: 4, fonts: ["Arial"], canvas, webgl: null, screenSize: [1024, 768], navigatorKeyCount: 50 });
    const unstable = JSON.stringify({ userAgent: "test", timeZone: "UTC", timezoneOffset: 0, language: "en", languages: ["en"] });
    const digest = (s) => createHash("sha256").update(s).digest("hex");
    const keys = { platform: "web", stable: `v2:${digest(stable)}`, unstable: `v2:${digest(unstable)}` };
    const fingerprint = { ...keys, components: { version: "web-v2", stable, unstable }, extra: "not-for-storage" };
    const first = await login({ fingerprint, complete: false });
    assert.doesNotMatch(JSON.stringify(first.req.session), /canvasDigest|userAgent|diagnostic/);
    assert.doesNotMatch(JSON.stringify(await models.PendingSignup.findOne()), /data:image|not-for-storage/);
    const { req } = await finish(first, "NightOwl");
    const row = await models.FingerprintDiagnostic.findOne({ userId: req.session.user.id })
      .select("+components +fingerprint").lean();
    assert.equal(row.componentStatus, "verified");
    assert.equal(row.signal, "present");
    assert.equal(row.components.stable.canvasDigest, digest(canvas));
    assert.equal(row.components.stable.canvas, undefined);
    assert.deepEqual(row.fingerprint, keys);
  });

  it("distinguishes an invalid fingerprint from absent evidence", async function () {
    const first = await login({ fingerprint: { stable: { $gt: "invalid-input" } }, complete: false });
    assert.doesNotMatch(JSON.stringify(first.req.session), /invalid-input/);
    assert.doesNotMatch(JSON.stringify(await models.PendingSignup.findOne()), /invalid-input/);
    const { req } = await finish(first, "NightOwl");
    const row = await models.FingerprintDiagnostic.findOne({ userId: req.session.user.id }).lean();
    assert.equal(row.signal, "invalid");
    assert.equal(row.componentStatus, "absent");
  });

  it("retains invalid component status without retaining malformed input", async function () {
    const fingerprint = { ...fp, components: { version: "web-v2", stable: "invalid-input", unstable: "{}" } };
    const first = await login({ fingerprint, complete: false });
    assert.doesNotMatch(JSON.stringify(first.req.session), /invalid-input/);
    assert.doesNotMatch(JSON.stringify(await models.PendingSignup.findOne()), /invalid-input/);
    const { req } = await finish(first, "NightOwl");
    const row = await models.FingerprintDiagnostic.findOne({ userId: req.session.user.id }).lean();
    assert.equal(row.signal, "present");
    assert.equal(row.componentStatus, "invalid");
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

  it("does not restrict a stable-only banned-device signup without a digest", async function () {
    await models.User.create({ id: "banned", name: "banned", email: ["other@example.test"], banned: true, fingerprints: [{ ...fp, unstable: "other" }] });
    const { req, res } = await login();
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ email: identity.email }).lean();
    assert.equal(user.flagged, false);
    assert.equal(req.session.user.id, user.id);
    assert.deepEqual(user.fingerprints, [fp]);
    assert.equal(await models.Ban.countDocuments({ userId: user.id, type: "ipFlag" }), 0);
  });

  it("restricts rather than hard-blocks a locale-bound banned-device signup", async function () {
    const reference = componentFingerprint({ canvas: "data:image/png;base64,AA==", userAgent: "reference-agent" });
    const candidate = componentFingerprint({ canvas: "data:image/png;base64,BB==", userAgent: "candidate-agent" });
    const referenceInfo = diagnostics.inspectComponents(reference.components, reference);
    assert.equal(referenceInfo.componentStatus, "verified");
    await models.User.create({
      id: "banned", name: "banned", email: ["other@example.test"], banned: true,
      fingerprints: [{
        platform: reference.platform,
        stable: reference.stable,
        unstable: reference.unstable,
        restrictDigest: referenceInfo.restrictDigest,
      }],
    });
    const { req, res } = await login({ fingerprint: candidate });
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ email: identity.email }).lean();
    assert.equal(req.session.user.id, user.id);
    assert.equal(user.flagged, true);
    assert.equal(user.fingerprints.length, 1);
    assert.match(user.fingerprints[0].restrictDigest, /^v1:[0-9a-f]{64}$/);
    assert.equal(await models.Ban.countDocuments({ userId: user.id, type: "ipFlag" }), 1);
  });

  for (const [name, existing, returnTo, expected] of [
    ["login", true, "/game/clicked?spectate=true", "/game/clicked?spectate=true"],
    ["signup", false, "/game/clicked?spectate=true", "/welcome?signup=1&redirect=%2Fgame%2Fclicked%3Fspectate%3Dtrue"],
    ["login with unsafe return", true, "/\t/attacker.example", "/"],
  ]) {
    it(`returns the Discord ${name} to a validated destination even without fingerprint evidence`, async function () {
      if (existing) await account({ discordId: "discord-return" });
      const session = {};
      const prepRes = { send(body) { this.body = body; } };
      await discordPrepare({ body: { returnTo }, session }, prepRes);
      const startRes = {};
      discordStart({ query: { attempt: prepRes.body.attemptId }, session }, startRes);
      if (expected !== "/") {
        assert.match(startRes.oauthState, /^[a-f0-9]{24}$/);
        assert.equal(startRes.oauthState, prepRes.body.attemptId);
      }
      const target = await new Promise((resolve, reject) => {
        discordCallback({
          session,
          query: { state: startRes.oauthState },
          discordProfile: { id: "discord-return", email: identity.email, username: "discord" },
          headers: { "x-forwarded-for": "198.51.100.20" }, connection: {},
        }, { redirect: resolve, status() { return this; }, send: reject });
      });
      if (existing) assert.equal(target, expected);
      else {
        const [path, token] = target.split("#");
        assert.equal(path, expected);
        assert.ok(token);
      }
    });
  }

  it("collects and records a fingerprint through the Discord OAuth path", async function () {
    await account();
    const raw = componentFingerprint({ canvas: "data:image/png;base64,CC==", userAgent: "discord-agent" });
    const prepReq = { session: {}, body: { fingerprint: raw } };
    const prepRes = {
      statusCode: 200, body: null,
      status(code) { this.statusCode = code; return this; },
      send(body) { this.body = body; return this; },
      sendStatus(code) { this.statusCode = code; return this; },
    };
    await discordPrepare(prepReq, prepRes);
    assert.equal(prepRes.statusCode, 200);
    const attemptId = prepRes.body.attemptId;
    assert.match(attemptId, /^[a-f0-9]{24}$/);
    assert.ok(prepReq.session.discordFingerprints[attemptId]?.diagnostic?.components);

    const req = {
      ...prepReq,
      query: { state: attemptId },
      headers: { "x-forwarded-for": "198.51.100.20" },
      connection: {},
    };
    const doneValue = await new Promise((resolve, reject) => {
      discordVerify(
        req, "fixture-access", "fixture-refresh",
        { id: "d-1", email: identity.email, username: "discord", global_name: "DiscordName" },
        (err, value) => (err ? reject(err) : resolve(value))
      );
    });
    assert.ok(doneValue);
    assert.equal(Object.keys(req.session.discordFingerprints).length, 0);
    const user = await models.User.findOne({ id: "login-user" }).lean();
    assert.equal(user.fingerprints.length, 1);
    assert.equal(user.fingerprints[0].stable, raw.stable);
    assert.match(user.fingerprints[0].restrictDigest, /^v1:[0-9a-f]{64}$/);
    const row = await models.FingerprintDiagnostic.findOne({ userId: "login-user", source: "login" })
      .select("+components").lean();
    assert.ok(row);
    assert.equal(row.components.stable.platform, "Win32");
    assert.equal(row.components.stable.canvas, undefined);
  });

  it("carries a Discord fingerprint through signup and stores its components", async function () {
    const raw = componentFingerprint({ canvas: "data:image/png;base64,CC==", userAgent: "discord-signup" });
    const prepReq = { session: {}, body: { fingerprint: raw } };
    const prepRes = {
      statusCode: 200, body: null,
      status(code) { this.statusCode = code; return this; },
      send(body) { this.body = body; return this; },
      sendStatus(code) { this.statusCode = code; return this; },
    };
    await discordPrepare(prepReq, prepRes);
    const attemptId = prepRes.body.attemptId;
    assert.match(attemptId, /^[a-f0-9]{24}$/);
    const req = {
      ...prepReq,
      query: { state: attemptId },
      headers: { "x-forwarded-for": "198.51.100.20" },
      connection: {},
    };
    const result = await new Promise((resolve, reject) => {
      discordVerify(
        req, "fixture-access", "fixture-refresh",
        { id: "d-1", email: "new-discord@example.test", username: "discord", global_name: "DiscordName" },
        (err, value) => (err ? reject(err) : resolve(value))
      );
    });
    assert.ok(result?.signupToken);
    const pending = await models.PendingSignup.findOne().lean();
    assert.equal(pending.fingerprint.stable, raw.stable);
    assert.match(pending.diagnostic.restrictDigest, /^v1:[0-9a-f]{64}$/);
    const res = {
      body: result, statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      send(body) { this.body = body; return this; },
      sendStatus(code) { this.statusCode = code; return this; },
    };
    const finished = await finish({ req, res }, "DiscordNew");
    assert.equal(finished.res.statusCode, 200);
    const user = await models.User.findOne({ email: "new-discord@example.test" }).lean();
    assert.ok(user);
    assert.equal(user.fingerprints.length, 1);
    assert.equal(user.fingerprints[0].stable, raw.stable);
    assert.match(user.fingerprints[0].restrictDigest, /^v1:[0-9a-f]{64}$/);
    const rows = await models.FingerprintDiagnostic.find({ userId: user.id, source: "signup" }).select("+components").lean();
    assert.equal(rows.length, 1);
    assert.ok(rows[0].components);
    assert.equal(rows[0].components.stable.canvas, undefined);
  });

  it("binds Discord evidence to the matching OAuth attempt", async function () {
    await account();
    const rawA = componentFingerprint({ canvas: "data:image/png;base64,AA==", userAgent: "attempt-a", timeZone: "UTC" });
    const rawB = componentFingerprint({ canvas: "data:image/png;base64,BB==", userAgent: "attempt-b", timeZone: "America/New_York" });
    const prepReq = { session: {}, body: {} };
    const prepRes = () => ({
      statusCode: 200, body: null,
      status(code) { this.statusCode = code; return this; },
      send(body) { this.body = body; return this; },
      sendStatus(code) { this.statusCode = code; return this; },
    });
    prepReq.body = { fingerprint: rawA };
    const resA = prepRes();
    await discordPrepare(prepReq, resA);
    prepReq.body = { fingerprint: rawB };
    const resB = prepRes();
    await discordPrepare(prepReq, resB);
    const idA = resA.body.attemptId;
    const idB = resB.body.attemptId;
    assert.notEqual(idA, idB);
    const req = {
      ...prepReq,
      query: { state: idB },
      headers: { "x-forwarded-for": "198.51.100.20" },
      connection: {},
    };
    await new Promise((resolve, reject) => {
      discordVerify(
        req, "fixture-access", "fixture-refresh",
        { id: "d-1", email: identity.email, username: "discord", global_name: "DiscordName" },
        (err, value) => (err ? reject(err) : resolve(value))
      );
    });
    const user = await models.User.findOne({ id: "login-user" }).lean();
    assert.equal(user.fingerprints.length, 1);
    assert.equal(user.fingerprints[0].stable, rawB.stable);
    assert.ok(req.session.discordFingerprints[idA]);
    assert.equal(req.session.discordFingerprints[idB], undefined);
  });

  it("records an absent login diagnostic when a returning login has no fingerprint", async function () {
    await account();
    const { req, res } = await login({ fingerprint: null });
    assert.equal(res.statusCode, 200);
    const row = await models.FingerprintDiagnostic.findOne({ userId: "login-user", source: "login" }).lean();
    assert.ok(row);
    assert.equal(row.signal, "absent");
  });

  it("records component evidence for a disallowed-domain signup denial", async function () {
    const raw = componentFingerprint({ canvas: "data:image/png;base64,DD==", userAgent: "domain-denied" });
    // identity.test is outside the configured example.test domain.
    identity.email = "blocked@notallowed.invalid";
    const denied = await login({ fingerprint: raw });
    assert.equal(denied.res.statusCode, 403);
    const row = await models.FingerprintDiagnostic.findOne({ source: "signup", outcome: "blocked-email-domain" })
      .select("+components").lean();
    assert.ok(row);
    assert.ok(row.components);
    assert.equal(row.components.stable.canvas, undefined);
    assert.equal(row.userId, undefined);
  });
});
