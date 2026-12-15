const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const schemas = require("../db/schemas");
const { createFingerprintMongo, loadWithModels } = require("./helpers/fingerprintMongo");

function fixture() {
  const stable = JSON.stringify({ platform: "test Ω", hardwareConcurrency: 4, fonts: ["Arial"], canvas: "data:image/png;base64,AA==", webgl: null, screenSize: [1024, 768], navigatorKeyCount: 50 });
  const unstable = JSON.stringify({ userAgent: "test", timeZone: "UTC", timezoneOffset: 0, language: "en", languages: ["en"] });
  const hash = (s) => "v2:" + createHash("sha256").update(s).digest("hex");
  return { platform: "web", stable: hash(stable), unstable: hash(unstable), components: { version: "web-v2", stable, unstable } };
}

describe("fingerprint diagnostics", function () {
  this.timeout(20000);
  let db, diagnostics, matcher, previous, previousCore;
  before(async function () {
    db = await createFingerprintMongo();
    db.models.FingerprintDiagnostic = db.models.User.db.model("FingerprintDiagnostic", schemas.FingerprintDiagnostic);
    diagnostics = loadWithModels("../../modules/fingerprintDiagnostics", db.models);
    matcher = loadWithModels("../../modules/fingerprintBan", db.models);
    previous = process.env.FINGERPRINT_DIAGNOSTICS;
    process.env.FINGERPRINT_DIAGNOSTICS = "true";
    previousCore = process.env.FINGERPRINT_CORE_MATCHING;
    process.env.FINGERPRINT_CORE_MATCHING = "true";
  });
  after(async function () {
    if (previous === undefined) delete process.env.FINGERPRINT_DIAGNOSTICS;
    else process.env.FINGERPRINT_DIAGNOSTICS = previous;
    if (previousCore === undefined) delete process.env.FINGERPRINT_CORE_MATCHING;
    else process.env.FINGERPRINT_CORE_MATCHING = previousCore;
    matcher?.restore();
    diagnostics?.restore();
    if (db) await db.close();
  });
  it("matches a new client's unchanged v2 keys against a hash-only account", async function () {
    const raw = fixture();
    const fp = matcher.loaded.normalizeFingerprint(raw);
    const { components, ...keys } = raw;
    assert.deepEqual(fp, keys);
    await db.models.User.create({ id: "legacy", name: "legacy", banned: true, fingerprints: [keys] });
    await db.models.Ban.create({ id: "legacy-site-ban", userId: "legacy", type: "site", permissions: ["signIn"], expires: 0 });
    assert.equal(await matcher.loaded.checkFingerprintBan(fp), "block");
    assert.equal(await matcher.loaded.checkFingerprintBan({ ...fp, unstable: "different" }), "restrict");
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
  it("stores timestamped login/signup decisions without retaining the raw canvas or denied payload", async function () {
    const raw = fixture(), fp = matcher.loaded.normalizeFingerprint(raw);
    fp.coreDigest = "a".repeat(64);
    const { recordFingerprintDiagnostic } = diagnostics.loaded;
    await recordFingerprintDiagnostic({ userId: "new", source: "signup", outcome: "allowed", raw, fp, checks: { fingerprint: "no-match" } });
    await recordFingerprintDiagnostic({ userId: "new", source: "login", raw, fp });
    await recordFingerprintDiagnostic({ source: "signup", outcome: "blocked-fingerprint", raw, fp });
    const rows = await db.models.FingerprintDiagnostic.find({}).select("+checks +components +fingerprint").lean();
    assert.equal(rows.length, 3);
    const allowed = rows.find((row) => row.outcome === "allowed");
    assert.equal(allowed.checks.fingerprint, "no-match");
    assert.equal(allowed.fingerprint.coreDigest, undefined);
    assert.equal(allowed.components.stable.platform, "test Ω");
    assert.equal(allowed.components.stable.canvas, undefined);
    assert.match(allowed.components.stable.canvasDigest, /^[0-9a-f]{64}$/);
    assert.ok(allowed.expiresAt > allowed.at);
    const denied = rows.find((row) => row.outcome === "blocked-fingerprint");
    assert.equal(denied.userId, undefined);
    assert.equal(denied.components, undefined);
    assert.equal(denied.fingerprint, undefined);
    assert.equal(rows.filter((row) => row.source === "login").length, 1);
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

  it("derives a canvas-independent core digest from verified components", function () {
    const { inspectComponents } = diagnostics.loaded;
    const unstable = JSON.stringify({ userAgent: "test", timeZone: "UTC", timezoneOffset: 0, language: "en", languages: ["en"] });
    const base = {
      platform: "Win32", hardwareConcurrency: 8, fonts: ["Tahoma", "Arial"],
      canvas: "data:image/png;base64,AA==", webgl: { vendor: "V", renderer: "R", pixels: "a".repeat(64) },
      screenSize: [1920, 1080], navigatorKeyCount: 72,
    };
    const build = (stableObj) => {
      const stable = JSON.stringify(stableObj);
      const hash = (v) => "v2:" + createHash("sha256").update(v).digest("hex");
      const raw = { platform: "web", stable: hash(stable), unstable: hash(unstable) };
      return inspectComponents({ version: "web-v2", stable, unstable }, raw);
    };
    const first = build(base);
    const otherCanvas = build({ ...base, canvas: "data:image/png;base64,BB==" });
    const otherScreen = build({ ...base, screenSize: [1920, 1200] });
    const reorderedFonts = build({ ...base, fonts: ["Arial", "Tahoma"] });
    assert.equal(first.componentStatus, "verified");
    assert.match(first.coreDigest, /^[0-9a-f]{64}$/);
    assert.equal(first.coreDigest, otherCanvas.coreDigest);
    assert.notEqual(first.components.stable.canvasDigest, otherCanvas.components.stable.canvasDigest);
    assert.notEqual(first.coreDigest, otherScreen.coreDigest);
    assert.equal(first.coreDigest, reorderedFonts.coreDigest);
  });

  it("does not derive a core digest when core matching is disabled", function () {
    const raw = fixture();
    const fp = matcher.loaded.normalizeFingerprint(raw);
    const saved = process.env.FINGERPRINT_CORE_MATCHING;
    process.env.FINGERPRINT_CORE_MATCHING = "false";
    try {
      const result = diagnostics.loaded.inspectComponents(raw.components, fp);
      assert.equal(result.componentStatus, "verified");
      assert.equal(result.coreDigest, undefined);
    } finally {
      process.env.FINGERPRINT_CORE_MATCHING = saved;
    }
  });
});
