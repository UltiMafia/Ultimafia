const assert = require("node:assert/strict");
const { createFingerprintMongo, loadWithModels } = require("./helpers/fingerprintMongo");

const fp = { platform: "web", stable: "shared", unstable: "same" };
const digest = "v1:" + "a".repeat(64);

describe("account separation enforcement", function () {
  this.timeout(10000);
  let database, models, matcher, linkage;
  before(async function () {
    database = await createFingerprintMongo();
    models = database.models;
    matcher = loadWithModels("../../modules/fingerprintBan", models);
    linkage = loadWithModels("../../modules/accountLinkage", models);
  });
  beforeEach(async function () {
    for (const model of [models.User, models.Ban, models.AccountUnlink, models.ManualAccountLink]) {
      await model.deleteMany({});
    }
  });
  after(async function () {
    linkage?.restore();
    matcher?.restore();
    if (database) await database.close();
  });

  for (const banType of ["site", "game"]) {
    for (const tier of ["exact", "restrict"]) {
      it(`excludes only the separated account's ${banType} ${tier} match`, async function () {
        const record = { ...fp, restrictDigest: digest };
        const observed = tier === "exact" ? fp : { ...fp, stable: "changed", unstable: "changed" };
        await models.User.create([
          { id: "allowed", fingerprints: [record] },
          { id: "banned", banned: banType === "site", fingerprints: [record] },
        ]);
        if (banType === "game") {
          await models.Ban.create({ id: "ban", userId: "banned", type: "game", permissions: ["playGame"], expires: 0 });
        }
        await linkage.loaded.recordAccountUnlink("allowed", "banned", "mod");
        assert.equal(await matcher.loaded.checkFingerprintBan(observed, digest, "allowed"), null);
        // Anonymous observations and the banned account itself have no exemption.
        const expected = tier === "exact" ? "block" : "restrict";
        assert.equal(await matcher.loaded.checkFingerprintBan(observed, digest), expected);
        assert.equal(await matcher.loaded.checkFingerprintBan(observed, digest, "banned"), expected);
        await models.User.create({ id: "third", banned: true, fingerprints: [record] });
        assert.equal(await matcher.loaded.checkFingerprintBan(observed, digest, "allowed"), expected);
        await models.User.deleteOne({ id: "third" });
        // Explicit relinking restores inference, without changing the history.
        await linkage.loaded.addAccountLink("allowed", "banned");
        assert.equal(await matcher.loaded.checkFingerprintBan(observed, digest, "allowed"), expected);
      });
    }
  }
});
