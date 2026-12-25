const chai = require("chai");
const { createFingerprintMongo, loadWithModels } = require("./helpers/fingerprintMongo");

const should = chai.should();

describe("modules/accountLinkage account separation", function () {
  this.timeout(10000);
  let database, models, separateAccounts, loaded;
  before(async function () {
    database = await createFingerprintMongo();
    models = database.models;
    loaded = loadWithModels("../../modules/accountLinkage", models);
    ({ separateAccounts } = loaded.loaded);
  });
  after(async function () {
    if (loaded) loaded.restore();
    if (database) await database.close();
  });

  it("preserves shared and distinct IP and fingerprint history when separating a pair", async function () {
    await models.User.create([
      {
        id: "one",
        name: "one",
        ip: ["198.51.100.3", "198.51.100.4"],
        fingerprints: [
          { platform: "web", stable: "stable", unstable: "same" },
          { platform: "web", stable: "stable", unstable: "one-only" },
        ],
      },
      {
        id: "two",
        name: "two",
        ip: ["198.51.100.3", "198.51.100.5"],
        fingerprints: [
          { platform: "web", stable: "stable", unstable: "same" },
          { platform: "web", stable: "stable", unstable: "two-only" },
        ],
      },
    ]);

    (await separateAccounts("one", "two")).should.equal(true);

    const [one, two] = await Promise.all([
      models.User.findOne({ id: "one" }).lean(),
      models.User.findOne({ id: "two" }).lean(),
    ]);
    one.ip.should.deep.equal(["198.51.100.3", "198.51.100.4"]);
    two.ip.should.deep.equal(["198.51.100.3", "198.51.100.5"]);
    one.fingerprints.should.deep.equal([
      { platform: "web", stable: "stable", unstable: "same" },
      { platform: "web", stable: "stable", unstable: "one-only" },
    ]);
    two.fingerprints.should.deep.equal([
      { platform: "web", stable: "stable", unstable: "same" },
      { platform: "web", stable: "stable", unstable: "two-only" },
    ]);
    for (const id of ["one", "two"]) {
      (await loaded.loaded.getDirectLinkedAccountIds(id)).should.deep.equal([id]);
    }
  });

  it("preserves raw legacy evidence representations as well as diagnostic IPs", async function () {
    await models.User.deleteMany({ id: { $in: ["one", "two"] } });
    await models.User.collection.insertMany([
      { id: "one", name: "one", fingerprints: [{ platform: " web ", stable: " stable ", unstable: null }] },
      { id: "two", name: "two", fingerprints: [{ platform: "web", stable: "stable" }] },
    ]);
    await models.FingerprintDiagnostic.create([
      { userId: "one", source: "login", ip: "198.51.100.3" },
      { userId: "two", source: "login", ip: "198.51.100.3" },
    ]);
    const before = await models.User.find({ id: { $in: ["one", "two"] } }).sort("id").lean();
    (await separateAccounts("one", "two")).should.equal(true);
    const after = await models.User.find({ id: { $in: ["one", "two"] } }).sort("id").lean();
    after.should.deep.equal(before);
    const diagnostics = await models.FingerprintDiagnostic.find({}).select("+ip").lean();
    diagnostics.length.should.equal(2);
    diagnostics.forEach((row) => row.ip.should.equal("198.51.100.3"));
  });
});
