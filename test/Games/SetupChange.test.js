const dotenv = require("dotenv").config();
const { expect } = require("chai");
const shortid = require("shortid");
const db = require("../../db/db");
const models = require("../../db/models");
const redis = require("../../modules/redis");
const Game = require("../../Games/types/Mafia/Game");
const SecretDictatorGame = require("../../Games/types/SecretDictator/Game");
const WackyWordsGame = require("../../Games/types/WackyWords/Game");
const SpotItGame = require("../../Games/types/SpotIt/Game");
const ChessGame = require("../../Games/types/Chess/Game");
const BounceGame = require("../../Games/types/Bounce/Game");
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

  function stateLengthsFor(gameType) {
    const states = constants.configurableStates[gameType] || {};
    return Object.fromEntries(
      Object.entries(states).map(([name, limits]) => [name, limits.default])
    );
  }

  async function makeLobby({
    total = 3,
    seated = 2,
    GameClass = Game,
    gameType = "Mafia",
    setup = {
      id: "base-setup",
      name: "Base Setup",
      gameType,
      total,
      roles: [{ Villager: total - 1, Mafioso: 1 }],
    },
    stateLengths = stateLengthsFor(gameType),
    settings = {},
  } = {}) {
    const users = [makeUser("Host"), makeUser("Alice"), makeUser("Bob")];
    const host = users[0];
    const game = new GameClass({
      id: shortid.generate(),
      hostId: host.id,
      settings: {
        setup,
        stateLengths,
        pregameWaitLength: 1,
        private: true,
        ranked: false,
        competitive: false,
        ...settings,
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

  describe("non-Mafia games", function () {
    function secretDictatorRoles(liberals) {
      return JSON.stringify([
        { "Liberal:": liberals, "Fascist:": 1, "Dictator:": 1 },
      ]);
    }

    it("lets the host switch to a setup for another game type", async function () {
      const setup = await createSetup({
        name: "Five Player SD",
        gameType: "Secret Dictator",
        total: 5,
        roles: secretDictatorRoles(3),
      });
      const { game, alice } = await makeLobby({
        GameClass: SecretDictatorGame,
        gameType: "Secret Dictator",
        setup: {
          id: "base-sd",
          name: "Base SD",
          gameType: "Secret Dictator",
          total: 3,
          roles: secretDictatorRoles(1),
        },
      });

      await game.changeSetup(setup.id);

      expect(game.setup.id).to.equal(setup.id);
      expect(game.setup.name).to.equal("Five Player SD");
      expect(game.setup.gameType).to.equal("Secret Dictator");
      expect(game.setup.roles).to.deep.equal([
        { "Liberal:": 3, "Fascist:": 1, "Dictator:": 1 },
      ]);
      expect(received(alice, "setup").some((info) => info.id === setup.id)).to.equal(true);
      await waitFor(async () => {
        const info = await redis.getGameInfo(game.id);
        return (
          info.settings.setup === setup.id &&
          Number(info.settings.total) === 5
        );
      });
    });

    it("refreshes cached setup flags in Spot It and Wacky Words", async function () {
      const spotIt = await makeLobby({
        GameClass: SpotItGame,
        gameType: "Spot It",
        setup: {
          id: "base-spotit",
          name: "The Tower",
          gameType: "Spot It",
          total: 3,
          roles: [{ "Steeplejack:": 3 }],
        },
      });
      expect(spotIt.game.isWell).to.equal(false);
      const well = await createSetup({
        name: "The Well",
        gameType: "Spot It",
        total: 3,
        roles: JSON.stringify([{ "Welldigger:": 3 }]),
      });
      await spotIt.game.changeSetup(well.id);
      expect(spotIt.game.isWell).to.equal(true);
      const tower = await createSetup({
        name: "Tower Again",
        gameType: "Spot It",
        total: 3,
        roles: JSON.stringify([{ "Steeplejack:": 3 }]),
      });
      await spotIt.game.changeSetup(tower.id);
      expect(spotIt.game.isWell).to.equal(false);

      const wacky = await makeLobby({
        GameClass: WackyWordsGame,
        gameType: "Wacky Words",
        setup: {
          id: "base-ww",
          name: "Alien",
          gameType: "Wacky Words",
          total: 3,
          roles: [{ "Alien:": 1, "Player:": 2 }],
        },
      });
      expect(Boolean(wacky.game.hasAlien)).to.equal(true);
      expect(Boolean(wacky.game.hasGambler)).to.equal(false);
      const gambler = await createSetup({
        name: "Gambler Host",
        gameType: "Wacky Words",
        total: 3,
        roles: JSON.stringify([{ "Gambler:": 1, "Host:": 1, "Player:": 1 }]),
      });
      await wacky.game.changeSetup(gambler.id);
      expect(Boolean(wacky.game.hasAlien)).to.equal(false);
      expect(Boolean(wacky.game.hasGambler)).to.equal(true);
      expect(Boolean(wacky.game.hasHost)).to.equal(true);
      const neighbor = await createSetup({
        name: "Neighbor Host",
        gameType: "Wacky Words",
        total: 3,
        roles: JSON.stringify([{ "Neighbor:": 1, "Host:": 1, "Player:": 1 }]),
      });
      await wacky.game.changeSetup(neighbor.id);
      expect(Boolean(wacky.game.hasAlien)).to.equal(false);
      expect(Boolean(wacky.game.hasGambler)).to.equal(false);
      expect(Boolean(wacky.game.hasGovernor)).to.equal(false);
      expect(Boolean(wacky.game.hasNeighbor)).to.equal(true);
      expect(Boolean(wacky.game.hasHost)).to.equal(false);
    });

    it("rejects setups with the wrong player count for fixed-size games", async function () {
      const { game, host } = await makeLobby({
        GameClass: ChessGame,
        gameType: "Chess",
        total: 2,
        seated: 1,
        setup: {
          id: "base-chess",
          name: "Chess",
          gameType: "Chess",
          total: 2,
          roles: [{ "Grandmaster:": 2 }],
        },
      });
      const wrong = await createSetup({
        name: "Three Player Chess",
        gameType: "Chess",
        total: 3,
        roles: JSON.stringify([{ "Grandmaster:": 3 }]),
      });

      await game.changeSetup(wrong.id);

      expect(game.setup.id).to.equal("base-chess");
      expect(
        received(host, "message").some((message) =>
          /Chess only supports 2-player setups/.test(message.content)
        )
      ).to.equal(true);
    });

    it("rejects wrong-size suggestions for fixed-size games", async function () {
      const { game, host } = await makeLobby({
        GameClass: ChessGame,
        gameType: "Chess",
        total: 2,
        seated: 1,
        setup: {
          id: "base-chess",
          name: "Chess",
          gameType: "Chess",
          total: 2,
          roles: [{ "Grandmaster:": 2 }],
        },
      });
      const wrong = await createSetup({
        name: "Three Player Chess",
        gameType: "Chess",
        total: 3,
        roles: JSON.stringify([{ "Grandmaster:": 3 }]),
      });

      await game.suggestSetup(wrong.id, game.players.array()[0]);

      expect(
        received(host, "message").some((message) =>
          /Chess only supports 2-player setups/.test(message.content)
        )
      ).to.equal(true);
      expect(
        received(host, "message").some((message) => message.setupSuggestion)
      ).to.equal(false);
    });

    it("rejects Bounce setups too small for the lobby's team count", async function () {
      const { game, host, alice } = await makeLobby({
        GameClass: BounceGame,
        gameType: "Bounce",
        total: 3,
        seated: 2,
        setup: {
          id: "base-bounce",
          name: "Three Bounce",
          gameType: "Bounce",
          total: 3,
          roles: [{ "Bouncer:": 3 }],
        },
        settings: { teams: 3 },
      });
      const tooSmall = await createSetup({
        name: "Two Bounce",
        gameType: "Bounce",
        total: 2,
        roles: JSON.stringify([{ "Bouncer:": 2 }]),
      });

      await game.changeSetup(tooSmall.id);
      expect(game.setup.id).to.equal("base-bounce");
      expect(
        received(host, "message").some((message) =>
          /Bounce with 3 teams needs a setup with at least 3 players/.test(
            message.content
          )
        )
      ).to.equal(true);

      const before = received(alice, "message").length;
      await game.suggestSetup(tooSmall.id, game.players.array()[1]);
      const added = received(alice, "message").slice(before);
      expect(added.some((message) => message.setupSuggestion)).to.equal(false);
      expect(
        added.some((message) =>
          /Bounce with 3 teams needs a setup with at least 3 players/.test(
            message.content
          )
        )
      ).to.equal(true);
    });

    it("lets players suggest setups in another game type", async function () {
      const setup = await createSetup({
        name: "Suggested SD",
        gameType: "Secret Dictator",
        total: 5,
        roles: secretDictatorRoles(3),
      });
      const { game, host, alice } = await makeLobby({
        GameClass: SecretDictatorGame,
        gameType: "Secret Dictator",
        setup: {
          id: "base-sd",
          name: "Base SD",
          gameType: "Secret Dictator",
          total: 5,
          roles: secretDictatorRoles(3),
        },
      });

      alice.socket.sendToServer("suggestSetup", setup.id);

      await waitFor(() =>
        received(host, "message").some((message) => message.setupSuggestion)
      );
      const suggestion = received(host, "message").find(
        (message) => message.setupSuggestion
      );
      expect(suggestion.content).to.equal(
        "Alice suggested the setup: Suggested SD (5 players)"
      );
      await game.changeSetup(suggestion.setupSuggestion.setupId);
      expect(game.setup.id).to.equal(setup.id);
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

    it("limits each player to three setup suggestions per minute", async function () {
      const setup = await createSetup({ name: "Rate Limited", ranked: true });
      const { game, alice } = await makeLobby({ total: 4, seated: 3 });
      const alicePlayer = game.players.array()[1];
      const suggestionCount = () =>
        received(alice, "message").filter((message) => message.setupSuggestion)
          .length;

      for (let i = 0; i < 3; i++) {
        await game.suggestSetup(setup.id, alicePlayer);
      }
      expect(suggestionCount()).to.equal(3);

      await game.suggestSetup(setup.id, alicePlayer);
      expect(suggestionCount()).to.equal(3);
      expect(
        received(alice, "message").some(
          (message) =>
            /only suggest 3 setups per minute/.test(message.content) &&
            /Try again in \d+s/.test(message.content)
        )
      ).to.equal(true);

      // The limit is per player: another player can still suggest.
      await game.suggestSetup(setup.id, game.players.array()[2]);
      expect(suggestionCount()).to.equal(4);

      // The window is rolling: only the oldest of Alice's 3 suggestions expires.
      const key = alice.id;
      const times = game.setupSuggestionTimes.get(key);
      times[0] -= 60 * 1000 + 1;
      await game.suggestSetup(setup.id, alicePlayer);
      expect(suggestionCount()).to.equal(5);

      // The other two are still inside the minute, so a fifth is blocked.
      await game.suggestSetup(setup.id, alicePlayer);
      expect(suggestionCount()).to.equal(5);
    });

    it("re-checks lobby state after loading a suggested setup", async function () {
      const setup = await createSetup({ name: "Slow Lookup", ranked: true });
      const { game, alice } = await makeLobby();
      const alicePlayer = game.players.array()[1];
      const originalFindOne = models.Setup.findOne;
      models.Setup.findOne = async (query) => {
        const result = await originalFindOne.call(models.Setup, query);
        game.started = true;
        return result;
      };
      try {
        await game.suggestSetup(setup.id, alicePlayer);
      } finally {
        models.Setup.findOne = originalFindOne;
      }

      expect(
        received(alice, "message").some((message) => message.setupSuggestion)
      ).to.equal(false);
      expect(
        received(alice, "message").some((message) =>
          /cannot be suggested right now/.test(message.content)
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
