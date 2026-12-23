const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
const { loadModule } = require("./helpers/vmModuleLoader");

describe("Shop catalog and purchases over HTTP", function () {
  let server, url, changes, stamps;

  beforeEach(async function () {
    changes = [];
    stamps = [];
    const user = { _id: "db-user", coins: 100, itemsOwned: {} };
    const game = {
      type: "Mafia", ranked: true, endTime: 1, winners: ["p1"],
      playerIdMap: JSON.stringify({ buyer: "p1" }),
      playerRoleMap: JSON.stringify({ buyer: "Villager" }),
    };
    const models = {
      User: {
        findOne: () => ({ ...user, select: () => user }),
        updateOne: ({ id }, { $inc }) => ({
          exec: async () => changes.push({ id, ...$inc }),
        }),
      },
      Game: { findOne: ({ id }) => ({ select: () => id === "win" ? game : null }) },
      Stamp: {
        findOne: async () => null,
        create: async (stamp) => stamps.push({ ...stamp }),
      },
    };
    const app = express();
    app.use(express.json());
    app.use(loadModule("routes/shop.js", {
      express,
      "./utils": { verifyLoggedIn: async () => "buyer" },
      "../db/models": models,
      "../data/constants": require("../data/constants"),
      "../lib/errors": require("../lib/errors"),
      "../modules/logging": () => ({ error: () => {} }),
      "../modules/redis": { cacheUserInfo: async () => {} },
    }));
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    url = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async function () {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  function buy(item, gameId) {
    return fetch(`${url}/spendCoins`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ item, gameId }),
    });
  }

  it("publishes unique keys without the retired capacity upgrade", async function () {
    const { shopItems } = await (await fetch(`${url}/info`)).json();
    const keys = shopItems.map((item) => item.key);
    assert.equal(new Set(keys).size, keys.length);
    assert.ok(keys.includes("avatarShape") && keys.includes("stamp"));
    assert.ok(!keys.includes("bonusRedHearts"));
  });

  for (const item of [19, "19", "bonusRedHearts"]) {
    it(`rejects stale purchase ${JSON.stringify(item)} without charging`, async function () {
      const response = await buy(item);
      assert.equal(response.status, 400);
      assert.deepEqual(changes, []);
      assert.deepEqual(stamps, []);
    });
  }

  it("charges the listed price for the selected key, not its position", async function () {
    const { shopItems } = await (await fetch(`${url}/info`)).json();
    const square = shopItems.find((item) => item.key === "avatarShape");
    assert.equal((await buy(square.key)).status, 200);
    assert.deepEqual(changes, [{ id: "buyer", coins: -square.price, "itemsOwned.avatarShape": 1 }]);
  });

  it("validates the game before charging and keeps the ranked stamp border", async function () {
    assert.equal((await buy("stamp")).status, 400);
    assert.deepEqual(changes, []);
    const response = await buy("stamp", "win");
    assert.equal(response.status, 200);
    assert.equal((await response.json()).borderType, "r");
    assert.deepEqual(changes, [{ id: "buyer", coins: -5, "itemsOwned.stamp": 1 }]);
    assert.equal(stamps.length, 1);
    assert.equal(stamps[0].gameId, "win");
    assert.equal(stamps[0].borderType, "r");
    assert.equal(stamps[0].userId, "buyer");
  });
});
