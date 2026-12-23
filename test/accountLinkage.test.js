const chai = require("chai");
const { createFingerprintMongo, loadWithModels } = require("./helpers/fingerprintMongo");

const should = chai.should();

describe("modules/accountLinkage", function () {
  this.timeout(10000);
  let database, models, getDirectLinkedAccountIds, loaded;
  before(async function () {
    database = await createFingerprintMongo();
    models = database.models;
    loaded = loadWithModels("../../modules/accountLinkage", models);
    ({ getDirectLinkedAccountIds } = loaded.loaded);
  });
  after(async function () {
    if (loaded) loaded.restore();
    if (database) await database.close();
  });

  it("stores one symmetric manual pair through failures and concurrent edits", async function () {
    const { addAccountLink, removeAccountLink } = loaded.loaded;
    await models.User.create([{ id: "a", name: "A" }, { id: "b", name: "B" }]);
    const check = async (linked) => {
      const a = await getDirectLinkedAccountIds("a");
      const b = await getDirectLinkedAccountIds("b");
      a.includes("b").should.equal(linked);
      b.includes("a").should.equal(linked);
      (await models.ManualAccountLink.countDocuments()).should.equal(Number(linked));
    };
    const update = models.ManualAccountLink.updateOne;
    try {
      models.ManualAccountLink.updateOne = async () => { throw new Error("write failed"); };
      await require("node:assert/strict").rejects(addAccountLink("a", "b"), /write failed/);
    } finally {
      models.ManualAccountLink.updateOne = update;
    }
    await check(false);
    await addAccountLink("a", "b");
    await addAccountLink("b", "a");
    await check(true);
    await Promise.all([removeAccountLink("b", "a"), addAccountLink("a", "b")]);
    await check(Boolean(await models.ManualAccountLink.exists({ members: "a" })));
    await removeAccountLink("a", "b");
    await check(false);
  });

  it("removes shared evidence and diagnostics and suppresses the pair when evidence returns", async function () {
    const { removeSharedLinkEvidence, addAccountLink, removeAccountLink } = loaded.loaded;
    const members = ["unlink-a", "unlink-b"];
    const _id = JSON.stringify(members);
    const ip = ["198.51.100.20"];
    const fp = { platform: "web", stable: "shared", unstable: "same" };
    const otherFp = { ...fp, unstable: "other" };
    await models.User.create([...members, "unlink-other"].map((id) => ({ id, name: id, ip, fingerprints: [fp] })));
    await models.FingerprintDiagnostic.create([
      ...members.map((userId) => ({ userId, source: "login", fingerprint: fp })),
      { userId: members[0], source: "login", fingerprint: otherFp },
      { userId: "unlink-other", source: "login", fingerprint: fp },
    ]);

    (await getDirectLinkedAccountIds(members[0])).sort().should.deep.equal([...members, "unlink-other"]);
    (await removeSharedLinkEvidence(members[1], members[0], "mod")).should.deep.equal({ ips: ip, fingerprintCount: 1 });
    const users = await models.User.find({ id: { $in: members } }).lean();
    users.length.should.equal(2);
    for (const user of users) {
      user.ip.should.deep.equal([]);
      user.fingerprints.should.deep.equal([]);
    }
    const diagnostics = await models.FingerprintDiagnostic.find({}).select("+fingerprint").sort("userId").lean();
    diagnostics.map(({ userId, fingerprint }) => [userId, fingerprint]).should.deep.equal([
      [members[0], otherFp], ["unlink-other", fp],
    ]);

    await models.User.updateMany({ id: { $in: members } }, { $set: { ip, fingerprints: [fp] } });
    for (const id of members) {
      (await getDirectLinkedAccountIds(id)).sort().should.deep.equal([id, "unlink-other"]);
    }

    // An existing manual link still counts, even with a suppression record.
    await models.ManualAccountLink.create({ _id, members });
    (await getDirectLinkedAccountIds(members[0])).sort().should.deep.equal([...members, "unlink-other"]);
    await addAccountLink(members[1], members[0]);
    should.equal(await models.AccountUnlink.exists({ _id }), null);
    (await getDirectLinkedAccountIds(members[1])).sort().should.deep.equal([...members, "unlink-other"]);
    await removeAccountLink(...members);
    (await getDirectLinkedAccountIds(members[0])).sort().should.deep.equal([...members, "unlink-other"]);
  });

  it("records a sorted suppression for active accounts without shared evidence", async function () {
    const { removeSharedLinkEvidence } = loaded.loaded;
    const members = ["no-evidence-a", "no-evidence-b"];
    await models.User.create(members.map((id) => ({ id, name: id })));
    (await removeSharedLinkEvidence(members[1], members[0], "mod")).should.deep.equal({ ips: [], fingerprintCount: 0 });
    const record = await models.AccountUnlink.findById(JSON.stringify(members)).lean();
    should.exist(record);
    record.members.should.deep.equal(members);
    record.modId.should.equal("mod");
    record.at.should.be.a("number").and.be.greaterThan(0);
  });

  it("does not suppress a missing or soft-deleted account", async function () {
    const { removeSharedLinkEvidence } = loaded.loaded;
    await models.User.create([
      { id: "active", name: "active" },
      { id: "deleted", name: "deleted", deleted: true },
    ]);
    should.equal(await removeSharedLinkEvidence("active", "missing", "mod"), null);
    should.equal(await removeSharedLinkEvidence("active", "deleted", "mod"), null);
    (await models.AccountUnlink.countDocuments({ members: "active" })).should.equal(0);
  });

  it("matches direct IP and exact same-record fingerprint links without stable-only or transitive expansion", async function () {
    await models.User.create([
      {
        id: "source",
        name: "source",
        ip: ["198.51.100.1"],
        fingerprints: [
          { platform: "web", stable: "stable-a", unstable: "unstable-a" },
          { platform: " ", stable: "ignored", unstable: "ignored" },
        ],
      },
      { id: "ip-alt", name: "ip-alt", ip: ["198.51.100.1"] },
      {
        id: "fingerprint-alt",
        name: "fingerprint-alt",
        fingerprints: [
          { platform: "web", stable: "stable-a", unstable: "unstable-a" },
        ],
      },
      {
        id: "stable-only",
        name: "stable-only",
        fingerprints: [
          { platform: "web", stable: "stable-a", unstable: "other" },
        ],
      },
      {
        id: "cross-record",
        name: "cross-record",
        fingerprints: [
          { platform: "web", stable: "stable-a", unstable: "other" },
          { platform: "web", stable: "other", unstable: "unstable-a" },
        ],
      },
      {
        id: "transitive-only",
        name: "transitive-only",
        ip: ["203.0.113.2"],
        fingerprints: [
          { platform: "web", stable: "stable-b", unstable: "unstable-b" },
        ],
      },
      {
        id: "bridge",
        name: "bridge",
        ip: ["198.51.100.1", "203.0.113.2"],
      },
    ]);
    // Bypass Mongoose casting to exercise malformed legacy stored data.
    await models.User.collection.insertOne({
      id: "malformed",
      name: "malformed",
      fingerprints: [{ platform: "web", stable: "stable-a", unstable: 7 }],
    });

    const ids = await getDirectLinkedAccountIds("source");
    ids.sort().should.deep.equal(["bridge", "fingerprint-alt", "ip-alt", "source"]);
  });

  it("normalizes legacy whitespace, preserves NUL-distinct tuples, and rejects malformed candidates", async function () {
    await models.User.deleteMany({ id: { $in: ["source", "ip-alt", "fingerprint-alt", "stable-only", "cross-record", "transitive-only", "bridge", "malformed"] } });
    await models.User.create({ id: "source", name: "source", fingerprints: [
      { platform: "web\u0000x", stable: "a", unstable: "b\u0000c" },
      { platform: "web", stable: "legacy", unstable: "" },
    ] });
    await models.User.collection.insertMany([
      { id: "legacy", name: "legacy", fingerprints: [{ platform: " web ", stable: " legacy ", unstable: null }] },
      { id: "nul-match", name: "nul-match", fingerprints: [{ platform: "web\u0000x", stable: "a", unstable: "b\u0000c" }] },
      { id: "nul-collision", name: "nul-collision", fingerprints: [{ platform: "web", stable: "x\u0000a", unstable: "b\u0000c" }] },
      { id: "numeric", name: "numeric", fingerprints: [{ platform: "web", stable: "legacy", unstable: 0 }] },
    ]);
    (await getDirectLinkedAccountIds("source")).sort().should.deep.equal(["legacy", "nul-match", "source"]);
  });
});
