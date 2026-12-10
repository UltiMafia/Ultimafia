const chai = require("chai");
const { createFingerprintMongo, loadWithModels } = require("./helpers/fingerprintMongo");

chai.should();

describe("modules/accountLinkage manual link", function () {
  this.timeout(10000);
  let database, models, loaded, linkage;
  before(async function () {
    database = await createFingerprintMongo();
    models = database.models;
    loaded = loadWithModels("../../modules/accountLinkage", models);
    linkage = loaded.loaded;
  });
  after(async function () {
    if (loaded) loaded.restore();
    if (database) await database.close();
  });

  beforeEach(async function () {
    await models.User.deleteMany({});
  });

  it("gives both accounts each other's IPs so they are linked, and unlink undoes it", async function () {
    await models.User.create([
      { id: "a", name: "a", ip: ["198.51.100.1"] },
      { id: "b", name: "b", ip: ["198.51.100.2"] },
      { id: "c", name: "c", ip: ["198.51.100.9"] },
    ]);
    (await linkage.getDirectLinkedAccountIds("a")).should.have.members(["a"]);

    const added = await linkage.addSharedLinkEvidence("a", "b");
    added.ips.should.have.members(["198.51.100.1", "198.51.100.2"]);

    const [a, b] = await Promise.all([
      models.User.findOne({ id: "a" }).lean(),
      models.User.findOne({ id: "b" }).lean(),
    ]);
    a.ip.should.have.members(["198.51.100.1", "198.51.100.2"]);
    b.ip.should.have.members(["198.51.100.1", "198.51.100.2"]);
    (await linkage.getDirectLinkedAccountIds("a")).should.have.members(["a", "b"]);
    (await linkage.getDirectLinkedAccountIds("b")).should.have.members(["a", "b"]);
    (await linkage.getDirectLinkedAccountIds("c")).should.have.members(["c"]);

    await linkage.removeSharedLinkEvidence("a", "b");
    (await linkage.getDirectLinkedAccountIds("a")).should.have.members(["a"]);
  });

  it("is idempotent and reports when neither account has an IP or one is missing", async function () {
    await models.User.create([
      { id: "a", name: "a", ip: ["198.51.100.1"] },
      { id: "b", name: "b" },
      { id: "n1", name: "n1" },
    ]);
    await linkage.addSharedLinkEvidence("a", "b");
    await linkage.addSharedLinkEvidence("a", "b");
    (await models.User.findOne({ id: "b" }).lean()).ip.should.deep.equal(["198.51.100.1"]);

    (await linkage.addSharedLinkEvidence("b", "n1")).should.deep.equal({ ips: ["198.51.100.1"] });
    await models.User.deleteMany({});
    await models.User.create([{ id: "x", name: "x" }, { id: "y", name: "y" }]);
    (await linkage.addSharedLinkEvidence("x", "y")).should.deep.equal({ ips: [] });
    chai.expect(await linkage.addSharedLinkEvidence("x", "missing")).to.equal(null);
  });
});
