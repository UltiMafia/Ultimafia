const dotenv = require("dotenv").config();
const { expect } = require("chai");
const shortid = require("shortid");
const db = require("../../db/db");
const models = require("../../db/models");
const redis = require("../../modules/redis");
const Game = require("../../Games/types/Mafia/Game");
const User = require("../../Games/core/User");
const Socket = require("../../lib/sockets").TestSocket;
const constants = require("../../data/constants");

function makeUser(name) {
  return new User({
    id: shortid.generate(),
    socket: new Socket(),
    name,
    settings: {},
    isTest: true,
  });
}

function received(user, eventName) {
  return user.socket.clientMessages
    .filter((message) => message.eventName === eventName)
    .map((message) => message.data);
}

async function waitFor(predicate, timeout = 2000) {
  const started = Date.now();
  while (!(await predicate())) {
    if (Date.now() - started > timeout) throw new Error("Timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function createSetup(fields = {}) {
  return models.Setup.create({
    id: `sc-${shortid.generate()}`,
    name: "Ranked Approved",
    gameType: "Mafia",
    total: 3,
    roles: JSON.stringify([{ Villager: 2, Mafioso: 1 }]),
    hash: shortid.generate(),
    ...fields,
  });
}

describe("Setup change and setup suggestions", function () {
  const games = [];

  async function makeLobby({ total = 3, seated = 2 } = {}) {
    const users = [makeUser("Host"), makeUser("Alice"), makeUser("Bob")];
    const host = users[0];
    const game = new Game({
      id: shortid.generate(),
      hostId: host.id,
      settings: {
        setup: {
          id: "base-setup",
          name: "Base Setup",
          gameType: "Mafia",
          total,
          roles: [{ Villager: total - 1, Mafioso: 1 }],
        },
        stateLengths: {
          Day: constants.configurableStates.Mafia.Day.default,
          Night: constants.configurableStates.Mafia.Night.default,
        },
        pregameWaitLength: 1,
        private: true,
        ranked: false,
        competitive: false,
      },
      isTest: true,
    });
    await game.init();
    games.push(game);
    for (const user of users.slice(0, seated)) await game.userJoin(user);
    for (const user of users.slice(0, seated)) user.socket.flushMessages();
    return { game, host, alice: users[1], bob: users[2] };
  }

  beforeEach(async function () {
    await db.promise;
    await redis.client.flushdbAsync();
  });

  afterEach(async function () {
    for (const game of games.splice(0)) {
      try {
        await game.cancel();
      } catch (e) {
        // best effort cleanup
      }
    }
  });

  describe("ranked setup change", function () {
    it("lets the host switch to a ranked-approved setup before the game starts", async function () {
      const setup = await createSetup({ name: "Ranked One", ranked: true });
      const { game, host, alice } = await makeLobby();
      game.ranked = true;

      await game.changeSetup(setup.id);

      expect(game.setup.id).to.equal(setup.id);
      expect(game.setup.name).to.equal("Ranked One");
      expect(game.setup.roles).to.deep.equal([{ Villager: 2, Mafioso: 1 }]);
      expect(received(alice, "setup").some((info) => info.id === setup.id)).to.equal(true);
      expect(
        received(host, "message").some(
          (message) =>
            message.senderId === "server" &&
            message.content === "The setup has been changed to Ranked One."
        )
      ).to.equal(true);

      await waitFor(
        async () => (await redis.getGameInfo(game.id)).settings.setup === setup.id
      );
    });

    it("rejects a setup that is not approved for ranked play", async function () {
      const setup = await createSetup({
        name: "Not Ranked",
        ranked: false,
        gameSettings: { "Fixed Day Length": 1 },
      });
      const { game, host } = await makeLobby();
      game.ranked = true;
      const originalSetup = game.setup.id;
      const dayLength = game.states.find((state) => state.name === "Day").length;
      const nightLength = game.states.find((state) => state.name === "Night").length;

      await game.changeSetup(setup.id);

      expect(game.setup.id).to.equal(originalSetup);
      expect(game.states.find((state) => state.name === "Day").length).to.equal(dayLength);
      expect(game.states.find((state) => state.name === "Night").length).to.equal(nightLength);
      expect(
        received(host, "message").some((message) =>
          /not been approved for ranked play/.test(message.content)
        )
      ).to.equal(true);
      const info = await redis.getGameInfo(game.id);
      expect(info.settings.setup).to.equal(originalSetup);
    });

    it("allows a setup that is approved for both ranked and competitive play in a ranked lobby", async function () {
      const setup = await createSetup({
        name: "Both Modes",
        ranked: true,
        competitive: true,
      });
      const { game } = await makeLobby();
      game.ranked = true;

      await game.changeSetup(setup.id);

      expect(game.setup.id).to.equal(setup.id);
    });

    it("still rejects setup changes in competitive games", async function () {
      const setup = await createSetup({ name: "Competitive One", competitive: true });
      const { game, host } = await makeLobby();
      game.competitive = true;
      const originalSetup = game.setup.id;

      await game.changeSetup(setup.id);

      expect(game.setup.id).to.equal(originalSetup);
      expect(
        received(host, "message").some((message) =>
          /cannot be changed in competitive games/.test(message.content)
        )
      ).to.equal(true);
    });
  });

  describe("setup suggestions", function () {
    it("surfaces a player's suggestion to the lobby and lets the host apply it", async function () {
      const setup = await createSetup({ name: "Suggested Setup", ranked: true });
      const { game, host, alice } = await makeLobby();

      alice.socket.sendToServer("suggestSetup", setup.id);

      await waitFor(() =>
        received(host, "message").some((message) => message.setupSuggestion)
      );

      for (const user of [host, alice]) {
        const suggestion = received(user, "message").find(
          (message) => message.setupSuggestion
        );
        expect(suggestion.senderId).to.equal("server");
        expect(suggestion.content).to.equal(
          "Alice suggested the setup: Suggested Setup (3 players)"
        );
        expect(suggestion.setupSuggestion).to.deep.equal({
          setupId: setup.id,
          setupName: "Suggested Setup",
        });
      }

      const history = game.history.getHistoryInfo();
      const alert = history[-1].alerts.find((message) => message.setupSuggestion);
      expect(alert.setupSuggestion).to.deep.equal({
        setupId: setup.id,
        setupName: "Suggested Setup",
      });

      await game.changeSetup(alert.setupSuggestion.setupId);
      expect(game.setup.id).to.equal(setup.id);
    });

    it("rejects suggestions for unapproved ranked setups, wrong sizes and wrong game types", async function () {
      const { game, alice } = await makeLobby();
      game.ranked = true;

      const unapproved = await createSetup({ name: "Not Ranked", ranked: false });
      await game.suggestSetup(unapproved.id, game.players.array()[1]);
      expect(
        received(alice, "message").some((message) =>
          /not been approved for ranked play/.test(message.content)
        )
      ).to.equal(true);

      const tooSmall = await createSetup({ name: "Too Small", ranked: true, total: 1 });
      await game.suggestSetup(tooSmall.id, game.players.array()[1]);
      expect(
        received(alice, "message").some((message) =>
          /must have at least 2 players/.test(message.content)
        )
      ).to.equal(true);

      const wrongType = await createSetup({
        name: "Other Game",
        ranked: true,
        gameType: "Secret Dictator",
      });
      await game.suggestSetup(wrongType.id, game.players.array()[1]);
      expect(
        received(alice, "message").some((message) =>
          /must be a Mafia setup/.test(message.content)
        )
      ).to.equal(true);
    });

    it("does not broadcast suggestions in competitive or started games", async function () {
      const setup = await createSetup({ name: "Any Setup" });
      const { game, alice } = await makeLobby();

      game.competitive = true;
      await game.suggestSetup(setup.id, game.players.array()[1]);
      expect(
        received(alice, "message").some((message) =>
          /cannot be suggested right now/.test(message.content)
        )
      ).to.equal(true);

      const messagesBefore = received(alice, "message").length;
      game.competitive = false;
      game.started = true;
      await game.suggestSetup(setup.id, game.players.array()[1]);
      const after = received(alice, "message").slice(messagesBefore);
      expect(after.some((message) => message.setupSuggestion)).to.equal(false);
    });
  });
});
