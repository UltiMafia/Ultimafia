const chai = require("chai");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createFingerprintMongo, loadWithModels } = require("./helpers/fingerprintMongo");

const should = chai.should();

function rawWithComponents(canvas = "data:image/png;base64,AA==") {
  const stable = JSON.stringify({
    platform: "Win32", hardwareConcurrency: 8, fonts: ["Arial"],
    canvas, webgl: null, screenSize: [1920, 1080], navigatorKeyCount: 72,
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
}

describe("modules/fingerprintLogin", function () {
  this.timeout(10000);
  let database, models, recordLoginFingerprint, loaded, previousCore;
  before(async function () {
    database = await createFingerprintMongo();
    models = database.models;
    loaded = loadWithModels("../../modules/fingerprintLogin", models);
    ({ recordLoginFingerprint } = loaded.loaded);
    previousCore = process.env.FINGERPRINT_CORE_MATCHING;
    process.env.FINGERPRINT_CORE_MATCHING = "true";
  });
  after(async function () {
    if (previousCore === undefined) delete process.env.FINGERPRINT_CORE_MATCHING;
    else process.env.FINGERPRINT_CORE_MATCHING = previousCore;
    if (loaded) loaded.restore();
    if (database) await database.close();
  });

  it("records a normalized valid fingerprint for a returning account and ignores malformed login data", async function () {
    await models.User.create({ id: "returning", name: "returning", email: ["returning@example.test"] });
    await recordLoginFingerprint("returning", {
      platform: " web ",
      stable: " stable ",
      unstable: " unstable ",
    });
    await recordLoginFingerprint("returning", { platform: "web", stable: "", unstable: "bad" });

    const user = await models.User.findOne({ id: "returning" }).lean();
    user.fingerprints.should.deep.equal([
      { platform: "web", stable: "stable", unstable: "unstable" },
    ]);
    should.equal(await recordLoginFingerprint("returning", { platform: "web", stable: 4 }), null);
  });

  it("stores the verified canvas-independent core digest and updates legacy rows in place", async function () {
    const raw = rawWithComponents();
    const legacy = { platform: "web", stable: raw.stable, unstable: raw.unstable };
    await models.User.create({ id: "with-core", name: "with-core", email: ["with-core@example.test"], fingerprints: [legacy] });
    await recordLoginFingerprint("with-core", raw);
    let user = await models.User.findOne({ id: "with-core" }).lean();
    assert.equal(user.fingerprints.length, 1);
    assert.match(user.fingerprints[0].coreDigest, /^[0-9a-f]{64}$/);
    const core = user.fingerprints[0].coreDigest;

    await recordLoginFingerprint("with-core", raw);
    user = await models.User.findOne({ id: "with-core" }).lean();
    assert.equal(user.fingerprints.length, 1);
    assert.equal(user.fingerprints[0].coreDigest, core);

    // A canvas change produces a new stable hash but the same core digest.
    const otherCanvas = rawWithComponents("data:image/png;base64,BB==");
    await recordLoginFingerprint("with-core", otherCanvas);
    user = await models.User.findOne({ id: "with-core" }).lean();
    assert.equal(user.fingerprints.length, 2);
    assert.equal(user.fingerprints[1].coreDigest, core);
  });

  it("de-duplicates concurrent logins for the same triple", async function () {
    const raw = rawWithComponents();
    await models.User.create({ id: "race", name: "race", email: ["race@example.test"] });
    await Promise.all([
      recordLoginFingerprint("race", raw),
      recordLoginFingerprint("race", { platform: "web", stable: raw.stable, unstable: raw.unstable }),
    ]);
    const user = await models.User.findOne({ id: "race" }).lean();
    assert.equal(user.fingerprints.length, 1);
    assert.match(user.fingerprints[0].coreDigest, /^[0-9a-f]{64}$/);
  });
});
