const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const express = require("express");
require("dotenv").config();
const db = require("../../db/db");
const models = require("../../db/models");
const redis = require("../../modules/redis");
const setupRouter = require("../../routes/setup");

describe("Separate conversion phases setup persistence", function () {
  this.timeout(10000);

  it("preserves legacy identity, distinguishes opt-in, and persists edits", async function () {
    await db.promise;
    const userId = randomUUID();
    const user = await models.User.create({ id: userId, name: userId });
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      req.session = { user: { id: userId } };
      next();
    });
    app.use("/api/setup", setupRouter);
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");

    const url = `http://127.0.0.1:${server.address().port}/api/setup`;
    const setup = {
      name: `Conversion phases ${userId}`,
      gameType: "Mafia",
      roles: [{ "Philosopher:": 1, "Mafioso:": 1, "Villager:": 3 }],
      count: {},
      gameSettings: {},
    };
    const cooldown = `user:${userId}:rateLimit:createSetup`;
    async function save(fields) {
      await redis.client.delAsync(cooldown);
      const response = await fetch(`${url}/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...setup, ...fields }),
      });
      return { status: response.status, body: await response.text() };
    }
    async function read(path) {
      const response = await fetch(`${url}/${path}`);
      assert.equal(response.status, 200);
      return response.json();
    }

    try {
      const off = await save();
      assert.equal(off.status, 200, off.body);
      assert.equal((await read(off.body)).separateConversionPhases, false);
      const offDoc = await models.Setup.findOne({ id: off.body });
      await models.Setup.collection.updateOne({ _id: offDoc._id }, { $unset: { separateConversionPhases: "" } });
      assert.equal((await read(off.body)).separateConversionPhases, false);
      assert.equal((await save({ separateConversionPhases: false })).status, 409);
      assert.equal((await save({ separateConversionPhases: "true" })).status, 409);

      const on = await save({ separateConversionPhases: true });
      assert.equal(on.status, 200, on.body);
      assert.notEqual(on.body, off.body);
      assert.equal((await read(on.body)).separateConversionPhases, true);
      assert.equal((await read(`id?query=${on.body}`)).setups[0].separateConversionPhases, true);
      assert.equal((await save({ separateConversionPhases: true })).status, 409);

      const edited = await save({ id: on.body, editing: true, separateConversionPhases: false });
      assert.equal(edited.status, 200, edited.body);
      assert.equal(edited.body, on.body);
      assert.equal((await read(on.body)).separateConversionPhases, false);
      const onDoc = await models.Setup.findOne({ id: on.body });
      const version = await models.SetupVersion.findOne({ setup: onDoc._id, version: onDoc.version });
      assert.match(version.manifest, /Separate conversion phases: false/);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      const docs = await models.Setup.find({ creator: user._id }).select("_id");
      await models.SetupVersion.deleteMany({ setup: { $in: docs.map((doc) => doc._id) } });
      await models.Setup.deleteMany({ creator: user._id });
      await models.User.deleteOne({ _id: user._id });
      await redis.client.delAsync(cooldown);
    }
  });
});
