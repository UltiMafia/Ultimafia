const chai = require("chai");
const { createFingerprintMongo, loadWithModels } = require("./helpers/fingerprintMongo");

const should = chai.should();

describe("modules/accountLinkage reset", function () {
  this.timeout(10000);
  let database, models, clearAllLinkEvidence, loaded;
  before(async function () {
    database = await createFingerprintMongo();
    models = database.models;
    loaded = loadWithModels("../../modules/accountLinkage", models);
    ({ clearAllLinkEvidence } = loaded.loaded);
  });
  after(async function () {
    if (loaded) loaded.restore();
    if (database) await database.close();
  });

  it("clears IP, fingerprint and diagnostic evidence but preserves permanent unlinks", async function () {
    const members = ["reset-other", "reset-user"];
    const _id = JSON.stringify(members);
    await models.User.create({
      id: "reset-user",
      name: "reset-user",
      ip: ["198.51.100.10"],
      fingerprints: [{ platform: "web", stable: "stable", unstable: "unstable" }],
    });
    await models.AccountUnlink.create({ _id, members, modId: "mod", at: Date.now() });
    await models.FingerprintDiagnostic.create({ userId: "reset-user", source: "login" });

    await clearAllLinkEvidence();
    const user = await models.User.findOne({ id: "reset-user" }).lean();
    should.equal(user.ip, undefined);
    should.equal(user.fingerprints, undefined);
    (await models.FingerprintDiagnostic.countDocuments()).should.equal(0);
    const unlink = await models.AccountUnlink.findById(_id).lean();
    should.exist(unlink);
    unlink.members.should.deep.equal(members);
  });
});
