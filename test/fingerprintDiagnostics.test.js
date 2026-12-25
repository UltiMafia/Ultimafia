const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createFingerprintMongo, loadWithModels } = require("./helpers/fingerprintMongo");

function fixture() {
  const stable = JSON.stringify({ platform: "test Ω", hardwareConcurrency: 4, fonts: ["Arial"], canvas: "data:image/png;base64,AA==", webgl: null, screenSize: [1024, 768], navigatorKeyCount: 50 });
  const unstable = JSON.stringify({ userAgent: "test", timeZone: "UTC", timezoneOffset: 0, language: "en", languages: ["en"] });
  const hash = (s) => "v2:" + createHash("sha256").update(s).digest("hex");
  return { platform: "web", stable: hash(stable), unstable: hash(unstable), components: { version: "web-v2", stable, unstable } };
}

describe("fingerprint diagnostics", function () {
  this.timeout(20000);
  let db, diagnostics, matcher, previous;
  before(async function () {
    db = await createFingerprintMongo();
    diagnostics = loadWithModels("../../modules/fingerprintDiagnostics", db.models);
    matcher = loadWithModels("../../modules/fingerprintBan", db.models);
    previous = process.env.FINGERPRINT_DIAGNOSTICS;
    process.env.FINGERPRINT_DIAGNOSTICS = "true";
  });
  after(async function () {
    if (previous === undefined) delete process.env.FINGERPRINT_DIAGNOSTICS;
    else process.env.FINGERPRINT_DIAGNOSTICS = previous;
    matcher?.restore();
    diagnostics?.restore();
    if (db) await db.close();
  });
  it("matches exact and locale-bound restrict tiers against legacy and digest records", async function () {
    const raw = fixture();
    const fp = matcher.loaded.normalizeFingerprint(raw);
    const { components, ...keys } = raw;
    assert.deepEqual(fp, keys);
    await db.models.User.create({ id: "legacy", banned: true, fingerprints: [keys] });
    assert.equal(await matcher.loaded.checkFingerprintBan(fp), "block");
    // Stable-only legacy records no longer restrict without a locale-bound digest.
    assert.equal(await matcher.loaded.checkFingerprintBan({ ...fp, unstable: "different" }), null);

    const inspected = diagnostics.loaded.inspectComponents(raw.components, fp);
    assert.equal(inspected.componentStatus, "verified");
    assert.match(inspected.restrictDigest, /^v1:[0-9a-f]{64}$/);
    await db.models.User.create({ id: "digest", banned: true, fingerprints: [{ ...keys, restrictDigest: inspected.restrictDigest }] });
    assert.equal(
      await matcher.loaded.checkFingerprintBan({ ...fp, stable: "other", unstable: "different" }, inspected.restrictDigest),
      "restrict"
    );
  });

  it("derives the locale-bound restrict digest without canvas, userAgent or timezoneOffset", function () {
    const raw = fixture();
    const fp = matcher.loaded.normalizeFingerprint(raw);
    const inspected = diagnostics.loaded.inspectComponents(raw.components, fp);
    assert.equal(inspected.componentStatus, "verified");
    const base = inspected.restrictDigest;
    const components = inspected.components;
    const changedExcluded = JSON.parse(JSON.stringify(components));
    changedExcluded.stable.canvasDigest = "a".repeat(64);
    changedExcluded.unstable.userAgent = "other-agent";
    changedExcluded.unstable.timezoneOffset = 120;
    assert.equal(diagnostics.loaded.restrictDigestFor(changedExcluded), base);
    const sortA = JSON.parse(JSON.stringify(components));
    sortA.stable.fonts = ["B", "A"];
    sortA.stable.screenSize = [768, 1024];
    const sortB = JSON.parse(JSON.stringify(components));
    sortB.stable.fonts = ["A", "B"];
    sortB.stable.screenSize = [1024, 768];
    assert.equal(diagnostics.loaded.restrictDigestFor(sortA), diagnostics.loaded.restrictDigestFor(sortB));
    const changedLocale = JSON.parse(JSON.stringify(components));
    changedLocale.unstable.timeZone = "America/New_York";
    assert.notEqual(diagnostics.loaded.restrictDigestFor(changedLocale), base);
    const missingLanguages = JSON.parse(JSON.stringify(components));
    missingLanguages.unstable.languages = [];
    assert.equal(diagnostics.loaded.restrictDigestFor(missingLanguages), null);
    const emptyLanguage = JSON.parse(JSON.stringify(components));
    emptyLanguage.unstable.language = "";
    assert.equal(diagnostics.loaded.restrictDigestFor(emptyLanguage), null);
  });
  it("rejects malformed, oversized, unsupported, and key-mismatched components", function () {
    const raw = fixture();
    const check = (patch) => diagnostics.loaded.inspectComponents({ ...raw.components, ...patch }, raw).componentStatus;
    assert.equal(check({ stable: "x".repeat(50000) }), "invalid");
    assert.equal(check({ stable: "{" }), "invalid");
    assert.equal(check({ version: "unknown" }), "unsupported");
    assert.equal(check({ unstable: raw.components.unstable + " " }), "mismatch");
    assert.equal(diagnostics.loaded.inspectComponents(undefined, raw).componentStatus, "absent");
  });
  it("stores timestamped login/signup decisions and components without the raw canvas image", async function () {
    const raw = fixture(), fp = matcher.loaded.normalizeFingerprint(raw);
    const { recordFingerprintDiagnostic } = diagnostics.loaded;
    await recordFingerprintDiagnostic({ userId: "new", source: "signup", outcome: "allowed", raw, fp, ip: "203.0.113.7", checks: { fingerprint: "no-match" } });
    await recordFingerprintDiagnostic({ userId: "new", source: "login", raw, fp });
    await recordFingerprintDiagnostic({ source: "signup", outcome: "blocked-fingerprint", raw, fp });
    const rows = await db.models.FingerprintDiagnostic.find({}).select("+checks +components +fingerprint +ip").lean();
    assert.equal(rows.length, 3);
    const allowed = rows.find((row) => row.outcome === "allowed");
    assert.equal(allowed.ip, "203.0.113.7");
    assert.equal(allowed.checks.fingerprint, "no-match");
    assert.equal(allowed.components.stable.platform, "test Ω");
    assert.equal(allowed.components.stable.canvas, undefined);
    assert.match(allowed.components.stable.canvasDigest, /^[0-9a-f]{64}$/);
    assert.ok(allowed.at instanceof Date);
    const denied = rows.find((row) => row.outcome === "blocked-fingerprint");
    assert.equal(denied.userId, undefined);
    assert.equal(denied.components.stable.canvas, undefined);
    assert.match(denied.components.stable.canvasDigest, /^[0-9a-f]{64}$/);
    assert.deepEqual(denied.fingerprint, fp);
    assert.equal(rows.filter((row) => row.source === "login").length, 1);
  });

  it("always writes non-expiring component records for logout, game, and guest", async function () {
    const raw = fixture(), fp = matcher.loaded.normalizeFingerprint(raw);
    const { FingerprintDiagnostic } = db.models;
    const sources = ["logout", "game", "guest"];
    const submitted = [];
    const create = FingerprintDiagnostic.create;
    try {
      // Mongoose silently strips unknown fields, so check the submitted document too.
      FingerprintDiagnostic.create = function (doc) {
        submitted.push(doc);
        return create.call(this, doc);
      };
      const record = (source) => diagnostics.loaded.recordFingerprintDiagnostic({
        userId: "permanent", source, raw, fp,
      });
      process.env.FINGERPRINT_DIAGNOSTICS = "false";
      for (const source of sources) await record(source);
    } finally {
      FingerprintDiagnostic.create = create;
    }

    assert.deepEqual(submitted.map(({ source }) => source), sources);
    const stored = await FingerprintDiagnostic.collection.find({ userId: "permanent" }).toArray();
    assert.deepEqual(stored.map(({ source }) => source).sort(), [...sources].sort());
    for (const doc of [...submitted, ...stored]) {
      assert.equal(Object.hasOwn(doc, "expiresAt"), false);
      assert.equal(doc.components.stable.platform, "test Ω");
    }
  });

  it("accepts a canvas-sized snapshot instead of dropping it", function () {
    // A real 300x150 canvas data URL measured 82 KB, which the original 48 KB cap
    // silently discarded on every single login.
    const canvas = "data:image/png;base64," + "A".repeat(82000);
    const stable = JSON.stringify({
      platform: "Win32", hardwareConcurrency: 8, fonts: ["Arial"], canvas,
      webgl: null, screenSize: [1920, 1080], navigatorKeyCount: 72,
    });
    const unstable = JSON.stringify({
      userAgent: "test", timeZone: "UTC", timezoneOffset: 0, language: "en", languages: ["en"],
    });
    const hash = (v) => "v2:" + createHash("sha256").update(v).digest("hex");
    const fp = { platform: "web", stable: hash(stable), unstable: hash(unstable) };
    const result = diagnostics.loaded.inspectComponents(
      { version: "web-v2", stable, unstable }, fp
    );
    assert.equal(result.componentStatus, "verified");
    assert.equal(result.components.stable.canvas, undefined);
    assert.match(result.components.stable.canvasDigest, /^[0-9a-f]{64}$/);
  });

  it("distinguishes an oversized snapshot from a missing one", function () {
    const { inspectComponents } = diagnostics.loaded;
    const fp = { platform: "web", stable: "v2:x", unstable: "v2:y" };
    assert.equal(inspectComponents(undefined, fp).componentStatus, "absent");
    assert.equal(
      inspectComponents({ version: "web-v2", tooLarge: true }, fp).componentStatus,
      "oversized"
    );
    const huge = "x".repeat(200 * 1024 + 1);
    assert.equal(
      inspectComponents({ version: "web-v2", stable: huge, unstable: "{}" }, fp).componentStatus,
      "invalid"
    );
  });
});
