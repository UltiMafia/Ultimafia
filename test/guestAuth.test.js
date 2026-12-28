const assert = require("node:assert/strict");
const Module = require("node:module");
const { createHash } = require("node:crypto");
const schemas = require("../db/schemas");
const { createFingerprintMongo } = require("./helpers/fingerprintMongo");

const FP = { platform: "web", stable: "v2:gueststable", unstable: "v2:guestunstable" };

describe("Guest sessions and conversion", function () {
  this.timeout(30000);
  let database, models, router, guestHandler, authHandler, diagnostics;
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
    diagnostics = reload("../modules/fingerprintDiagnostics");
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

  function componentFingerprint({ canvas = "data:image/png;base64,AA==", userAgent = "test-agent", timeZone = "UTC", language = "en" } = {}) {
    const stable = JSON.stringify({ platform: "Win32", hardwareConcurrency: 8, fonts: ["Arial"], canvas, webgl: null, screenSize: [1920, 1080], navigatorKeyCount: 72 });
    const unstable = JSON.stringify({ userAgent, timeZone, timezoneOffset: 0, language, languages: [language] });
    const hash = (value) => "v2:" + createHash("sha256").update(value).digest("hex");
    return { platform: "web", stable: hash(stable), unstable: hash(unstable), components: { version: "web-v2", stable, unstable } };
  }

  // Guest creation requires a verified component snapshot, so use a real one
  // wherever a test just needs an ordinary successful guest.
  const GUEST_FP = componentFingerprint();

  async function createGuest({ ip = "198.51.100.40", fingerprint = GUEST_FP, session = {}, name } = {}) {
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
    assert.equal(user.fingerprints[0].stable, GUEST_FP.stable);
    assert.equal(user.tutorialCompleted, false);

    const diagnostic = await models.FingerprintDiagnostic.findOne({
      userId: user.id,
      source: "guest",
    }).select("+ip").lean();
    assert.ok(diagnostic);
    assert.equal(diagnostic.expiresAt, undefined);
    assert.equal(diagnostic.ip, "198.51.100.40");
  });

  it("rejects guest creation without a valid fingerprint", async function () {
    for (const body of [{}, { fingerprint: null }, { fingerprint: {} }]) {
      const req = makeReq({ body, ip: "198.51.100.41" });
      const res = makeRes();
      await guestHandler(req, res);
      assert.equal(res.statusCode, 400);
      assert.match(res.body, /Could not verify this device/);
      assert.equal(req.session.user, undefined);
    }
    assert.equal(await models.User.countDocuments({}), 0);
    const rows = await models.FingerprintDiagnostic.find({
      source: "guest",
      outcome: "blocked-fingerprint",
    }).select("+checks").lean();
    assert.equal(rows.length, 3);
    assert.deepEqual(
      rows.map((row) => row.checks.fingerprint).sort(),
      ["absent", "absent", "invalid"]
    );
  });

  it("requires a verified component snapshot to create a guest", async function () {
    const verified = componentFingerprint();
    const unverified = [
      { fingerprint: FP, componentStatus: "absent" },
      {
        fingerprint: { ...FP, components: { version: "web-v1" } },
        componentStatus: "unsupported",
      },
      {
        fingerprint: { ...FP, components: { version: "web-v2", stable: "not-json", unstable: "{}" } },
        componentStatus: "invalid",
      },
      {
        fingerprint: { ...verified, stable: "v2:" + "0".repeat(64) },
        componentStatus: "mismatch",
      },
      {
        fingerprint: { ...FP, components: { version: "web-v2", tooLarge: true } },
        componentStatus: "oversized",
      },
    ];
    for (const { fingerprint, componentStatus } of unverified) {
      const req = makeReq({ body: { fingerprint }, ip: "198.51.100.42" });
      const res = makeRes();
      await guestHandler(req, res);
      assert.equal(res.statusCode, 400, componentStatus);
      assert.match(res.body, /Could not verify this device/);
      assert.equal(req.session.user, undefined, componentStatus);
      const row = await models.FingerprintDiagnostic.findOne({
        source: "guest",
        outcome: "blocked-fingerprint",
        componentStatus,
      }).select("+checks").lean();
      assert.ok(row, componentStatus);
      assert.equal(row.checks.fingerprint, "unverified", componentStatus);
    }
    assert.equal(await models.User.countDocuments({}), 0);

    const accepted = await createGuest({ fingerprint: verified });
    assert.equal(accepted.res.statusCode, 200);
  });

  it("stores the restrict digest when a guest supplies a verified component snapshot", async function () {
    const raw = componentFingerprint();
    const { res } = await createGuest({ fingerprint: raw });
    assert.equal(res.statusCode, 200);
    const user = await models.User.findOne({ id: res.body.id }).lean();
    assert.match(user.fingerprints[0].restrictDigest, /^v1:[0-9a-f]{64}$/);
    const diagnostic = await models.FingerprintDiagnostic.findOne({ userId: res.body.id, source: "guest" }).select("+components").lean();
    assert.ok(diagnostic.components);
    assert.equal(diagnostic.components.stable.canvas, undefined);
  });

  it("allows only one concurrent guest for the same network and device evidence", async function () {
    const [first, second] = await Promise.all([createGuest(), createGuest()]);
    assert.deepEqual([first.res.statusCode, second.res.statusCode].sort(), [200, 403]);
    assert.equal(await models.User.countDocuments({ guest: true }), 1);
  });

  it("allows only one concurrent guest for the same requested name", async function () {
    const rawA = componentFingerprint({ canvas: "data:image/png;base64,AQ==", userAgent: "name-a" });
    const rawB = componentFingerprint({ canvas: "data:image/png;base64,Ag==", userAgent: "name-b", timeZone: "America/New_York", language: "fr" });
    const [first, second] = await Promise.all([
      createGuest({ ip: "198.51.100.50", fingerprint: rawA, name: "SameName" }),
      createGuest({ ip: "198.51.100.51", fingerprint: rawB, name: "SameName" }),
    ]);
    assert.deepEqual([first.res.statusCode, second.res.statusCode].sort(), [200, 422]);
    const winner = first.res.statusCode === 200 ? first : second;
    const loser = winner === first ? second : first;
    assert.match(loser.res.body.nameError, /taken/i);
    const user = await models.User.findOne({ id: winner.res.body.id }).select("+accountClaims").lean();
    assert.ok(user.accountClaims.includes("name"));
    assert.equal(await models.User.countDocuments({ guest: true }), 1);
  });

  it("records components for denied guest attempts without creating a user", async function () {
    await models.User.create({
      id: "existing",
      name: "Existing",
      ip: ["198.51.100.60"],
    });
    const raw = componentFingerprint({ canvas: "data:image/png;base64,BB==", userAgent: "denied-guest" });
    const { res } = await createGuest({ ip: "198.51.100.60", fingerprint: raw });
    assert.equal(res.statusCode, 403);
    assert.equal(await models.User.countDocuments({ guest: true }), 0);
    const row = await models.FingerprintDiagnostic.findOne({ source: "guest", outcome: "blocked-ip" })
      .select("+components").lean();
    assert.ok(row);
    assert.equal(row.userId, undefined);
    assert.ok(row.components);
    assert.equal(row.components.stable.canvas, undefined);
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

  it("keeps existing guests usable when the admin switch disables new sign-ups", async function () {
    await models.SiteSetting.create({ key: "guestSignups", value: false });
    await models.User.create({
      id: "guest-existing",
      name: "ExistingGuest",
      guest: true,
      guestGamesPlayed: 4,
    });
    const req = makeReq({
      body: { fingerprint: FP },
      session: { user: { id: "guest-existing", csrf: 5 } },
    });
    const res = makeRes();
    await guestHandler(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.id, "guest-existing");
    assert.equal(await models.User.countDocuments({ guest: true }), 1);
  });

  it("refuses the blocked mobile carrier range", async function () {
    for (const ip of ["172.56.104.49", "172.56.108.0", "172.56.109.255"]) {
      const { res } = await createGuest({ ip });
      assert.equal(res.statusCode, 403, ip);
    }
    assert.equal(await models.User.countDocuments({}), 0);
  });

  it("refuses a device matching a banned account's fingerprint", async function () {
    const bannedFp = componentFingerprint({ userAgent: "banned-agent" });
    await models.User.create({
      id: "banned-user",
      name: "banned",
      banned: true,
      fingerprints: [{
        platform: bannedFp.platform,
        stable: bannedFp.stable,
        unstable: bannedFp.unstable,
      }],
    });
    const exact = await createGuest({ fingerprint: bannedFp });
    assert.equal(exact.res.statusCode, 403);
    assert.match(exact.res.body, /not available on this device/);
    // A legacy record without a locale-bound digest is not a match when the
    // unstable hash differs, even with the same stable components.
    const partial = await createGuest({
      fingerprint: componentFingerprint({ userAgent: "other-agent" }),
    });
    assert.equal(partial.res.statusCode, 200);
    assert.equal(await models.User.countDocuments({ banned: true }), 1);
  });

  it("refuses a guest whose IP is used by another user", async function () {
    await models.User.create({ id: "clean-ip", name: "CleanIP", ip: ["198.51.100.40"] });
    const { res } = await createGuest();
    assert.equal(res.statusCode, 403);
    assert.match(res.body, /not available from this network/);
    assert.equal(await models.User.countDocuments({ guest: true }), 0);
  });

  it("refuses a guest whose exact fingerprint matches another user", async function () {
    await models.User.create({
      id: "clean-fp",
      name: "CleanFP",
      fingerprints: [{
        platform: GUEST_FP.platform,
        stable: GUEST_FP.stable,
        unstable: GUEST_FP.unstable,
      }],
    });
    const { res } = await createGuest();
    assert.equal(res.statusCode, 403);
    assert.match(res.body, /not available on this device/);
    assert.equal(await models.User.countDocuments({ guest: true }), 0);
  });

  it("refuses a guest whose locale-bound core matches another user", async function () {
    const reference = componentFingerprint({ canvas: "data:image/png;base64,AA==", userAgent: "reference-agent" });
    const candidate = componentFingerprint({ canvas: "data:image/png;base64,BB==", userAgent: "candidate-agent" });
    const inspected = diagnostics.inspectComponents(reference.components, reference);
    assert.equal(inspected.componentStatus, "verified");
    assert.ok(inspected.restrictDigest);
    await models.User.create({
      id: "clean-digest",
      name: "CleanDigest",
      fingerprints: [{
        platform: reference.platform,
        stable: reference.stable,
        unstable: reference.unstable,
        restrictDigest: inspected.restrictDigest,
      }],
    });
    const { res } = await createGuest({ fingerprint: candidate });
    assert.equal(res.statusCode, 403);
    assert.match(res.body, /not available on this device/);
    assert.equal(await models.User.countDocuments({ guest: true }), 0);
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
    assert.equal(user.tutorialCompleted, false);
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

  it("does not let guest conversion bypass a moderator name lock", async function () {
    await models.User.create({
      id: "locked-guest",
      name: "Guest2222",
      nameLocked: true,
      guest: true,
    });
    const session = { user: { id: "locked-guest", csrf: 123 } };

    const firstReq = makeReq({
      body: { idToken: "valid", fingerprint: FP },
      session,
    });
    const firstRes = makeRes();
    await authHandler(firstReq, firstRes);
    assert.equal(firstRes.statusCode, 200);
    assert.ok(firstRes.body.signupToken);

    const secondReq = makeReq({
      body: { signupToken: firstRes.body.signupToken, name: "DifferentName" },
      session: firstReq.session,
    });
    const secondRes = makeRes();
    await authHandler(secondReq, secondRes);
    assert.match(secondRes.body.nameError, /username is locked by a moderator/);

    const user = await models.User.findOne({ id: "locked-guest" }).lean();
    assert.equal(user.name, "Guest2222");
    assert.equal(user.nameLocked, true);
    assert.equal(user.guest, true);
    assert.equal(secondReq.session.user.id, "locked-guest");
  });

  for (const match of ["ip", "fingerprint", "flagged-ip"]) {
    it(`honors a guest's account separation during upgrade for ${match} evidence`, async function () {
      const ip = "198.51.100.40";
      await models.User.create([
        { id: "separated-guest", name: "SeparatedGuest", guest: true, ip: [ip], fingerprints: [FP] },
        {
          id: "counterpart", name: "Counterpart",
          banned: match !== "flagged-ip", flagged: match === "flagged-ip",
          ...(match === "fingerprint" ? { fingerprints: [FP] } : { ip: [ip] }),
        },
      ]);
      await models.AccountUnlink.create({
        _id: JSON.stringify(["counterpart", "separated-guest"]),
        members: ["counterpart", "separated-guest"], modId: "mod", at: Date.now(),
      });
      const session = { user: { id: "separated-guest", csrf: 123 } };
      const first = makeReq({ body: { idToken: "valid", fingerprint: FP }, session });
      const firstRes = makeRes();
      await authHandler(first, firstRes);
      assert.ok(firstRes.body?.signupToken);
      const second = makeReq({ body: { signupToken: firstRes.body.signupToken, name: "RegisteredGuest" }, session });
      const secondRes = makeRes();
      await authHandler(second, secondRes);
      assert.equal(secondRes.statusCode, 200);
      assert.equal(typeof secondRes.body?.csrf, "number");
      const user = await models.User.findOne({ id: "separated-guest" }).lean();
      assert.equal(user.guest, false);
      assert.notEqual(user.flagged, true);
      assert.equal(await models.Ban.countDocuments({ userId: user.id }), 0);
      const counterpart = await models.User.findOne({ id: "counterpart" }).lean();
      assert.deepEqual(match === "fingerprint" ? counterpart.fingerprints : counterpart.ip, match === "fingerprint" ? [FP] : [ip]);
    });
  }

  it("does not accept a client-supplied separation identity for anonymous signups", async function () {
    await models.User.create({ id: "banned", name: "Banned", banned: true, ip: ["198.51.100.40"], fingerprints: [FP] });
    await models.AccountUnlink.create({ _id: '["banned","exempt"]', members: ["banned", "exempt"] });
    const req = makeReq({ body: { idToken: "valid", fingerprint: FP, userId: "exempt", id: "exempt" } });
    const res = makeRes();
    await authHandler(req, res);
    assert.equal(req.session.user, undefined);
    assert.equal(res.body?.signupToken, undefined);
    assert.equal(await models.User.countDocuments({ guest: false, id: { $ne: "banned" } }), 0);
  });

  for (const match of ["ip", "fingerprint"]) {
    it(`rechecks non-separated ${match} matches when completing a guest upgrade`, async function () {
      const shared = match === "ip" ? { ip: ["198.51.100.40"] } : { fingerprints: [FP] };
      await models.User.create([
        { id: "upgrade-guest", name: "UpgradeGuest", guest: true },
        { id: "separated", name: "Separated", banned: true, ...shared },
      ]);
      await models.AccountUnlink.create({ _id: '["separated","upgrade-guest"]', members: ["separated", "upgrade-guest"] });
      const session = { user: { id: "upgrade-guest", csrf: 123 } };
      const first = makeReq({ body: { idToken: "valid", fingerprint: FP }, session });
      const firstRes = makeRes();
      await authHandler(first, firstRes);
      assert.ok(firstRes.body?.signupToken);
      await models.User.create({ id: "third", name: "Third", banned: true, ...shared });
      const second = makeReq({ body: { signupToken: firstRes.body.signupToken, name: "NewGuestName" }, session });
      const secondRes = makeRes();
      await authHandler(second, secondRes);
      assert.equal(typeof secondRes.body?.csrf, "undefined");
      assert.equal((await models.User.findOne({ id: "upgrade-guest" }).lean()).guest, true);
      assert.equal(session.user.id, "upgrade-guest");
    });
  }

  it("lets a guest keep the name they picked when they register", async function () {
    await models.User.create({
      id: "guest-keep",
      name: "ShadowFox",
      guest: true,
      tutorialCompleted: true,
      tutorialCompletedAt: Date.now(),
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
    assert.equal(user.tutorialCompleted, true);
  });

  it("does not inherit an old guest's false tutorial completion on upgrade", async function () {
    await models.User.create({
      id: "guest-legacy-tutorial",
      name: "LegacyTutorialGuest",
      guest: true,
      tutorialCompleted: true,
    });
    const session = { user: { id: "guest-legacy-tutorial", csrf: 321 } };
    const firstReq = makeReq({ body: { idToken: "valid", fingerprint: FP }, session });
    const firstRes = makeRes();
    await authHandler(firstReq, firstRes);
    assert.equal(firstRes.statusCode, 200);
    assert.ok(firstRes.body.signupToken);
    const secondReq = makeReq({
      body: { signupToken: firstRes.body.signupToken, name: "legacytut" },
      session: firstReq.session,
    });
    const secondRes = makeRes();
    await authHandler(secondReq, secondRes);
    assert.equal(secondRes.statusCode, 200);
    const user = await models.User.findOne({ id: "guest-legacy-tutorial" }).lean();
    assert.equal(user.guest, false);
    assert.equal(user.tutorialCompleted, false);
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
