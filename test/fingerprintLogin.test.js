const chai = require("chai");
const { createHash } = require("node:crypto");
const { createFingerprintMongo, loadWithModels } = require("./helpers/fingerprintMongo");

const should = chai.should();

describe("modules/fingerprintLogin", function () {
  this.timeout(10000);
  let database, models, recordLoginFingerprint, loaded;
  before(async function () {
    database = await createFingerprintMongo();
    models = database.models;
    loaded = loadWithModels("../../modules/fingerprintLogin", models);
    ({ recordLoginFingerprint } = loaded.loaded);
  });
  after(async function () {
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

  it("adds the restrict digest to an existing tuple in place", async function () {
    const stable = JSON.stringify({ platform: "Win32", hardwareConcurrency: 8, fonts: ["Arial"], canvas: "data:image/png;base64,AA==", webgl: null, screenSize: [1920, 1080], navigatorKeyCount: 72 });
    const unstable = JSON.stringify({ userAgent: "test", timeZone: "UTC", timezoneOffset: 0, language: "en", languages: ["en"] });
    const hash = (value) => "v2:" + createHash("sha256").update(value).digest("hex");
    const raw = {
      platform: "web",
      stable: hash(stable),
      unstable: hash(unstable),
      components: { version: "web-v2", stable, unstable },
    };
    const legacy = { platform: "web", stable: raw.stable, unstable: raw.unstable };
    await models.User.create({ id: "upgrade", name: "upgrade", fingerprints: [legacy] });
    await recordLoginFingerprint("upgrade", raw);
    await recordLoginFingerprint("upgrade", raw);
    const user = await models.User.findOne({ id: "upgrade" }).lean();
    user.fingerprints.should.have.length(1);
    user.fingerprints[0].stable.should.equal(raw.stable);
    user.fingerprints[0].restrictDigest.should.match(/^v1:[0-9a-f]{64}$/);
  });

  it("fences concurrent verified and hash-only observations into one tuple", async function () {
    const stable = JSON.stringify({ platform: "Win32", hardwareConcurrency: 8, fonts: ["Arial"], canvas: "data:image/png;base64,AA==", webgl: null, screenSize: [1920, 1080], navigatorKeyCount: 72 });
    const unstable = JSON.stringify({ userAgent: "test", timeZone: "UTC", timezoneOffset: 0, language: "en", languages: ["en"] });
    const hash = (value) => "v2:" + createHash("sha256").update(value).digest("hex");
    const raw = {
      platform: "web",
      stable: hash(stable),
      unstable: hash(unstable),
      components: { version: "web-v2", stable, unstable },
    };
    const legacy = { platform: "web", stable: raw.stable, unstable: raw.unstable };
    await models.User.create({ id: "race", name: "race", fingerprints: [] });
    await Promise.all([
      recordLoginFingerprint("race", raw),
      recordLoginFingerprint("race", legacy),
      recordLoginFingerprint("race", raw),
    ]);
    const user = await models.User.findOne({ id: "race" }).lean();
    user.fingerprints.should.have.length(1);
    user.fingerprints[0].stable.should.equal(raw.stable);
    user.fingerprints[0].restrictDigest.should.match(/^v1:[0-9a-f]{64}$/);
  });
});
