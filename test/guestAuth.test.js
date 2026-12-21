const assert = require("node:assert/strict");
const Module = require("node:module");
const schemas = require("../db/schemas");
const { createFingerprintMongo } = require("./helpers/fingerprintMongo");

const FP = { platform: "web", stable: "v2:gueststable", unstable: "v2:guestunstable" };

describe("Guest sessions and conversion", function () {
  this.timeout(30000);
  let database, models, router, guestHandler, authHandler;
  let allowSignIn = true;
  const cacheUserInfoCalls = [];
  let identity = { uid: "new-uid", email: "new@example.test" };
  let reputationMode = "clean";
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
    models.FingerprintDiagnostic = models.User.db.model(
      "FingerprintDiagnostic",
      schemas.FingerprintDiagnostic
    );
    models.SiteSetting = models.User.db.model("SiteSetting", schemas.SiteSetting);
    for (const [name, value] of Object.entries({
      NODE_ENV: "test",
      EMAIL_DOMAINS: '["example.test"]',
      FIREBASE_JSON_FILE: "blocked-ip-firebase-fixture.json",
      IP_API_IGNORE: "true",
      FINGERPRINT_DIAGNOSTICS: "true",
      IP_REPUTATION_DIR: "/tmp/um-no-ip-reputation-data",
    })) {
      environment.set(name, process.env[name]);
      process.env[name] = value;
    }
    replace("../db/models", models);
    replace("../modules/redis", {
      async hasPermission() {
        return allowSignIn;
      },
      async hasPermissions() {
        return allowSignIn;
      },
      async cacheUserPermissions() {},
      async cacheUserInfo(userId, reset) {
        cacheUserInfoCalls.push({ userId, reset });
      },
    });
    replace("../modules/logging", () => ({ error() {}, warn() {}, info() {} }));
    replace("../modules/userEligibility", {
      async syncRankedCompetitiveAccess() {},
    });
    replace("../modules/ipReputation", {
      async classify(ip) {
        if (!ip) return null;
        if (reputationMode === "unavailable") {
          return {
            ip,
            geo: null,
            asn: null,
            vpn: false,
            datacenter: false,
            isVpnOrHosting: false,
            source: "unavailable",
          };
        }
        const vpn = ip === "138.199.52.194";
        return {
          ip,
          geo: null,
          asn: null,
          vpn,
          datacenter: false,
          isVpnOrHosting: vpn,
          source: "local",
        };
      },
      async isVpnOrHosting(ip) {
        const result = await this.classify(ip);
        return Boolean(result && result.isVpnOrHosting);
      },
    });
    replace("../routes/report", { sendFlaggedUserDiscordAlert() {} });
    replace("../modules/emailAlias", { async findAliasAccount() { return null; } });
    replace("firebase-admin", {
      initializeApp() {},
      credential: { cert() { return {}; } },
      auth() {
        return {
          async verifyIdToken() {
            return { ...identity, email_verified: true };
          },
        };
      },
    });
    replace("passport", {
      use() {},
      serializeUser() {},
      deserializeUser() {},
      authenticate() {
        return () => {};
      },
    });
    replace("passport-discord", { Strategy: class {} });

    reload("../modules/fingerprintBan");
    reload("../modules/fingerprintDiagnostics");
    reload("../modules/fingerprintLogin");
    reload("../modules/userEvidence");
    reload("../modules/siteSettings");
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
      router = reload("../routes/auth");
      const routeHandler = (path) => {
        const layer = router.stack.find(
          (l) => l.route && l.route.path === path && l.route.methods.post
        );
        return layer.route.stack[0].handle;
      };
      guestHandler = routeHandler("/guest");
      authHandler = routeHandler("/");
    } finally {
      Module.prototype.require = originalRequire;
    }
  });

  beforeEach(async function () {
    await Promise.all(
      Object.values(models).map((model) => model.deleteMany({}))
    );
    allowSignIn = true;
    identity = { uid: "new-uid", email: "new@example.test" };
    reputationMode = "clean";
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

  function makeReq({ body = {}, session = {}, ip = "198.51.100.40" } = {}) {
    return {
      body,
      session,
      headers: { "x-forwarded-for": ip },
      connection: {},
    };
  }
  function makeRes() {
    return {
      statusCode: 200,
      body: null,
      headers: {},
      setHeader(name, value) {
        this.headers[name] = value;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      send(value) {
        this.body = value;
        return this;
      },
      sendStatus(code) {
        this.statusCode = code;
        return this;
      },
    };
  }

  async function createGuest({ ip = "198.51.100.40", fingerprint = FP, session = {}, name } = {}) {
    const body = { fingerprint };
    if (name !== undefined) body.name = name;
    const req = makeReq({ body, session, ip });
    const res = makeRes();
    await guestHandler(req, res);
    return { req, res };
  }

  it("creates a persistent guest account with evidence and a session", async function () {
    const { req, res } = await createGuest();
    assert.equal(res.statusCode, 200);
    assert.ok(res.body.id);
    assert.match(res.body.name, /^Guest\d+$/);
    assert.equal(req.session.user.id, res.body.id);
    assert.equal(typeof req.session.user.csrf, "number");

    const user = await models.User.findOne({ id: res.body.id }).lean();
    assert.equal(user.guest, true);
    assert.equal(user.banned, false);
    assert.deepEqual(user.ip, ["198.51.100.40"]);
    assert.equal(user.fingerprints.length, 1);
    assert.equal(user.fingerprints[0].stable, FP.stable);
    assert.equal(user.tutorialCompleted, true);

    const diagnostic = await models.FingerprintDiagnostic.findOne({
      userId: user.id,
      source: "guest",
    }).lean();
    assert.ok(diagnostic);
    assert.equal(diagnostic.expiresAt, undefined);
  });

  it("lets a guest pick a name", async function () {
    const { res } = await createGuest({ name: "  ShadowFox  " });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.name, "ShadowFox");
    const user = await models.User.findOne({ id: res.body.id }).lean();
    assert.equal(user.name, "ShadowFox");
    assert.equal(user.guest, true);
  });

  it("rejects invalid or taken guest names without creating a user", async function () {
    await models.User.create({ id: "real-user", name: "RealUser" });
    for (const name of ["abc", "a".repeat(21), "bad__name", "realuser", "has space", "Guest1111"]) {
      if (name === "Guest1111") {
        await models.User.create({ id: "other-guest", name: "Guest1111", guest: true });
      }
      const { res, req } = await createGuest({ name });
      assert.equal(res.statusCode, 422, name);
      assert.match(res.body.nameError, /valid name|taken/, name);
      assert.equal(req.session.user, undefined, name);
    }
    assert.equal(await models.User.countDocuments({ guest: true }), 1);
  });

  it("returns the existing identity when a session already exists", async function () {
    const first = await createGuest();
    const second = await createGuest({
      session: { ...first.req.session },
      ip: "198.51.100.41",
    });
    assert.equal(second.res.statusCode, 200);
    assert.equal(second.res.body.id, first.res.body.id);
    assert.equal(await models.User.countDocuments({}), 1);
  });

  it("refuses when the admin switch disables guest sign-ups", async function () {
    await models.SiteSetting.create({ key: "guestSignups", value: false });
    const { res, req } = await createGuest();
    assert.equal(res.statusCode, 403);
    assert.deepEqual(JSON.parse(res.body), { guestSignupsDisabled: true });
    assert.equal(req.session.user, undefined);
    assert.equal(await models.User.countDocuments({}), 0);
  });

  it("refuses the blocked mobile carrier range", async function () {
    for (const ip of ["172.56.104.49", "172.56.108.0", "172.56.109.255"]) {
      const { res } = await createGuest({ ip });
      assert.equal(res.statusCode, 403, ip);
    }
    assert.equal(await models.User.countDocuments({}), 0);
  });

  it("refuses a device matching a banned account's fingerprint", async function () {
    await models.User.create({
      id: "banned-user",
      name: "banned",
      banned: true,
      fingerprints: [FP],
    });
    const exact = await createGuest();
    assert.equal(exact.res.statusCode, 403);
    assert.match(exact.res.body, /not available on this device/);
    // Stable-only match (different unstable) is still a banned device.
    const partial = await createGuest({
      fingerprint: { ...FP, unstable: "v2:otherunstable" },
    });
    assert.equal(partial.res.statusCode, 403);
    assert.equal(await models.User.countDocuments({ banned: true }), 1);
  });

  it("refuses a network used by a banned account", async function () {
    await models.User.create({
      id: "banned-user",
      name: "banned",
      banned: true,
      ip: ["203.0.113.9"],
    });
    const { res } = await createGuest({ ip: "203.0.113.9" });
    assert.equal(res.statusCode, 403);
    assert.match(res.body, /not available from this network/);
  });

  it("refuses VPN and hosting networks for guests", async function () {
    const blocked = await createGuest({ ip: "138.199.52.194" });
    assert.equal(blocked.res.statusCode, 403);
    assert.match(blocked.res.body, /VPN or proxy/);
    assert.equal(await models.User.countDocuments({}), 0);
    const allowed = await createGuest({ ip: "209.6.96.65" });
    assert.equal(allowed.res.statusCode, 200);
  });

  it("fails closed when local IP reputation data is unavailable", async function () {
    reputationMode = "unavailable";
    const { res, req } = await createGuest({ ip: "209.6.96.65" });
    assert.equal(res.statusCode, 403);
    assert.match(res.body, /temporarily unavailable/);
    assert.equal(req.session.user, undefined);
    assert.equal(await models.User.countDocuments({}), 0);
  });

  it("upgrades a guest account in place when the guest registers", async function () {
    await models.User.create({
      id: "guest-1",
      name: "Guest1111",
      guest: true,
      guestGamesPlayed: 11,
      skillRating: { mu: 31, sigma: 7, gamesPlayed: 11, conservativeRank: 10 },
    });
    const session = { user: { id: "guest-1", csrf: 123 } };

    // First step: identity is verified, a pending sign-up token is issued.
    const firstReq = makeReq({
      body: { idToken: "valid", fingerprint: FP },
      session,
    });
    const firstRes = makeRes();
    await authHandler(firstReq, firstRes);
    assert.equal(firstRes.statusCode, 200);
    assert.ok(firstRes.body.signupToken);
    assert.ok(firstReq.session.pendingSignup);
    assert.equal(
      (await models.User.findOne({ id: "guest-1" }).lean()).guest,
      true
    );

    // Second step: choose the username; the guest doc becomes the account.
    cacheUserInfoCalls.length = 0;
    const secondReq = makeReq({
      body: { signupToken: firstRes.body.signupToken, name: "CoolPlayer" },
      session: firstReq.session,
    });
    const secondRes = makeRes();
    await authHandler(secondReq, secondRes);
    assert.equal(secondRes.statusCode, 200);
    assert.equal(typeof secondRes.body.csrf, "number");

    const users = await models.User.find({}).select("+accountClaims").lean();
    assert.equal(users.length, 1);
    const user = users[0];
    assert.equal(user.id, "guest-1");
    assert.equal(user.guest, false);
    assert.equal(user.name, "CoolPlayer");
    assert.equal(user.fbUid, "new-uid");
    assert.equal(user.guestGamesPlayed, 11);
    assert.equal(user.skillRating.mu, 31);
    assert.ok(user.email.includes("new@example.test"));
    assert.ok(
      user.accountClaims.includes("name") && user.accountClaims.includes("fbUid")
    );
    assert.equal(secondReq.session.user.id, "guest-1");
    // /api/user/info reads the Redis user cache; the upgrade must refresh it
    // (otherwise the old guest name sticks for up to an hour, even on reload).
    assert.ok(
      cacheUserInfoCalls.some(({ userId, reset }) => userId === "guest-1" && reset === true),
      "guest upgrade must refresh the Redis user info cache"
    );
  });

  it("lets a guest keep the name they picked when they register", async function () {
    await models.User.create({
      id: "guest-keep",
      name: "ShadowFox",
      guest: true,
    });
    const session = { user: { id: "guest-keep", csrf: 123 } };
    const firstReq = makeReq({ body: { idToken: "valid", fingerprint: FP }, session });
    const firstRes = makeRes();
    await authHandler(firstReq, firstRes);
    assert.equal(firstRes.statusCode, 200);
    const secondReq = makeReq({
      body: { signupToken: firstRes.body.signupToken, name: "shadowfox" },
      session: firstReq.session,
    });
    const secondRes = makeRes();
    await authHandler(secondReq, secondRes);
    assert.equal(secondRes.statusCode, 200);
    const user = await models.User.findOne({ id: "guest-keep" }).lean();
    assert.equal(user.guest, false);
    assert.equal(user.name, "shadowfox");
  });

  it("signs a guest session into an existing account", async function () {
    await models.User.create({
      id: "real-user",
      name: "RealUser",
      email: ["new@example.test"],
      fbUid: "new-uid",
    });
    await models.User.create({
      id: "guest-2",
      name: "Guest2222",
      guest: true,
    });
    const session = { user: { id: "guest-2", csrf: 5 } };
    const req = makeReq({ body: { idToken: "valid", fingerprint: FP }, session });
    const res = makeRes();
    await authHandler(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(req.session.user.id, "real-user");
    // The guest account is left alone (not converted or deleted).
    assert.equal(
      (await models.User.findOne({ id: "guest-2" }).lean()).guest,
      true
    );
  });

  it("does not report success while a failed sign-in leaves the guest session", async function () {
    await models.User.create({
      id: "real-user",
      name: "RealUser",
      email: ["new@example.test"],
      fbUid: "new-uid",
    });
    allowSignIn = false;
    const session = { user: { id: "guest-3", csrf: 5 } };
    await models.User.create({ id: "guest-3", name: "Guest3333", guest: true });
    const req = makeReq({ body: { idToken: "valid", fingerprint: FP }, session });
    const res = makeRes();
    await authHandler(req, res);
    assert.equal(res.statusCode, 403);
    assert.equal(req.session.user.id, "guest-3");
  });
});
