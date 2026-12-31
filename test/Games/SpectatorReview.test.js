const { expect } = require("chai");
const fs = require("node:fs");
const path = require("node:path");
const mongoose = require("mongoose");
const History = require("../../Games/core/History");
const schemas = require("../../db/schemas");
const express = require("express");
const { loadModule } = require("../helpers/vmModuleLoader");

const root = path.resolve(__dirname, "../..");

const meeting = { id: "watch", name: "Spectator Meeting", speech: true, messages: [
  { id: "original", meetingId: "watch", senderId: "s1", content: "Spectator-only message", time: 5 },
  { id: "quote", isQuote: true, fromState: 0, fromMeetingId: "watch", toMeetingId: "watch", messageId: "original" },
] };
const transcript = { 0: { watch: meeting } };
const GameDocument = mongoose.model("SpectatorReviewFixture", schemas.Game);

function makeGame(withChat) {
  let saved;
  let cleaned = 0;
  const errors = [];
  const models = {
    Game: class Game extends GameDocument {
      async save() { saved = this.toJSON(); return this; }
    },
    Setup: { findOne: () => ({ select: async () => ({ _id: new mongoose.Types.ObjectId() }) }) },
    User: { findOne: () => ({ select: async () => ({ _id: new mongoose.Types.ObjectId() }) }) },
  };
  // Only these imports are relevant to the save; all other game services are inert.
  const deps = Object.fromEntries([...fs.readFileSync(path.join(root, "Games/core/Game.js"), "utf8")
    .matchAll(/require\("([^"\n]+)"\)/g)].map((match) => [match[1], {}]));
  Object.assign(deps, { "../../db/models": models, "../../modules/logging": () => ({ error: e => errors.push(e) }) });
  const Game = loadModule("Games/core/Game.js", deps);
  const game = Object.assign(Object.create(Game.prototype), {
    id: "finished-game", currentState: 0, setup: { id: "setup" },
    players: [], playersGone: {}, originalRoles: {},
    spectatorsOld: withChat === null ? [] : [
      { id: "s1", connectionAccountId: "watcher", user: { id: "watcher" }, spectator: true },
      { id: "p1", connectionAccountId: "departed-player", user: { id: "departed-player" } },
    ],
    winners: { players: [], getWinnersInfo: () => ({ players: [], groups: [] }) },
    countsForRankings: () => false, refundHeartsForBotGame: async () => {},
    getGameTypeOptions: () => ({}),
    clearTimers() {}, clearBotKudosTimers() {}, broadcast() {},
    async finalizePostgameCleanup() { cleaned++; },
  });
  game.history = new History(game);
  game.spectatorHistory = new History(game, "spectator");
  for (const history of [game.history, game.spectatorHistory]) history.addState("Day", 0);
  game.spectatorHistory.addMeeting({ ...meeting, getMeetingInfo: () => ({ ...meeting, messages: withChat ? meeting.messages : [] }) });
  game.spectatorHistory.addMeeting({ id: "public", name: "Village", getMeetingInfo: () => { throw new Error("Do not copy other meetings"); } });
  return { game, errors, saved: () => saved, cleaned: () => cleaned };
}

describe("Saving spectator chat at postgame", () => {
  it("saves only the spectator meeting, including original state and quote IDs", async () => {
    const { game, errors, saved, cleaned } = makeGame(true);
    await Promise.all([game.endPostgame(), game.endPostgame()]);
    expect(errors).to.deep.equal([]);
    expect(cleaned()).to.equal(1);
    expect(saved()).to.have.property("spectatorHistory", JSON.stringify(transcript));
    expect(JSON.parse(saved().history)[0].meetings).to.deep.equal({});
  });

  for (const withChat of [null, false]) {
    it(`omits the transcript ${withChat === null ? "without spectators" : "when no one spoke"}`, async () => {
      const { game, errors, saved } = makeGame(withChat);
      await game.endPostgame();
      expect(errors).to.deep.equal([]);
      expect(saved()).not.to.have.property("spectatorHistory");
    });
  }
});

function reviewFixture(stored, viewerId = "ordinary-reviewer") {
  const query = (value) => ({ select() { return this; }, populate() { return this; },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } });
  const dependencies = {
    express, "../data/constants": require("../../data/constants"),
    "../db/models": { Game: { findOne: () => query({ ...stored, toJSON: () => structuredClone(stored) }) }, VanityUrl: { findOne: () => query(null) } },
    "./utils": {
      verifyLoggedIn: async () => viewerId,
      verifyPermission: async () => false,
    },
    "../lib/Utils": { remapCustomEmotes() {} },
    "../modules/competitiveFortune": {},
    "../modules/reviewPlayerSettings": require("../../modules/reviewPlayerSettings"),
    "../modules/devApi/policy": { devApiEnabled: () => true },
    "../modules/logging": () => ({ error(e) { throw e; } }),
    "../lib/errors": require("../../lib/errors"),
  };
  const app = express();
  app.use("/api/game", loadModule("routes/game.js", dependencies));
  return app;
}

async function review(stored, viewerId) {
  const app = reviewFixture(stored, viewerId);
  const server = await new Promise(resolve => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/game/finished-game/review/data`, {
      signal: AbortSignal.timeout(3000),
    });
    const text = await response.text();
    let body = text;
    try { body = JSON.parse(text); } catch (_) {}
    return { status: response.status, body };
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

describe("Spectator transcript review HTTP round trip", () => {
  for (const withChat of [true, false]) {
    it(`returns the saved game ${withChat ? "with its spectator transcript" : "without an empty transcript"}`, async () => {
      const { game, errors, saved } = makeGame(withChat);
      await game.endPostgame();
      expect(errors).to.deep.equal([]);
      const { status, body } = await review(saved());
      expect(status).to.equal(200);
      expect(body.history).to.equal(saved().history);
      if (withChat) {
        expect(body).to.have.property("spectatorHistory", JSON.stringify(transcript));
      } else {
        expect(body).not.to.have.property("spectatorHistory");
      }
    });

    it(`lets guests review the saved public game ${withChat ? "with chat" : "without chat"}`, async () => {
      const { game, errors, saved } = makeGame(withChat);
      await game.endPostgame();
      expect(errors).to.deep.equal([]);
      const { status, body } = await review(saved(), null);
      expect(status).to.equal(200);
      expect(body.history).to.equal(saved().history);
    });
  }

  it("keeps private games hidden from guests", async () => {
    const { game, saved } = makeGame(true);
    await game.endPostgame();
    const { status, body } = await review({ ...saved(), private: true }, null);
    expect(status).to.equal(404);
    expect(body).to.equal("Game not found");
  });

  it("lets a player who finished a private game review it", async () => {
    const { game, saved } = makeGame(true);
    await game.endPostgame();
    const stored = {
      ...saved(),
      private: true,
      players: ["seat-1"],
      users: [{ id: "private-player", settings: {} }],
      playerIdMap: JSON.stringify({ "private-player": "seat-1" }),
      spectators: [],
      spectatorsUsers: [],
      spectatorIdMap: "{}",
    };
    const { status, body } = await review(stored, "private-player");
    expect(status).to.equal(200);
    expect(body.history).to.equal(stored.history);
  });

  it("keeps private games hidden from other signed-in viewers", async () => {
    const { game, saved } = makeGame(true);
    await game.endPostgame();
    const stored = {
      ...saved(),
      private: true,
      players: ["seat-1"],
      users: [{ id: "private-player", settings: {} }],
      playerIdMap: JSON.stringify({ "private-player": "seat-1" }),
      spectators: [],
      spectatorsUsers: [],
      spectatorIdMap: "{}",
    };
    const { status, body } = await review(stored, "outsider");
    expect(status).to.equal(404);
    expect(body).to.equal("Game not found");
  });

  it("keeps Testing lobby reviews hidden from guests", async () => {
    const { game, saved } = makeGame(true);
    await game.endPostgame();
    const { status, body } = await review({ ...saved(), lobby: "Testing" }, null);
    expect(status).to.equal(404);
    expect(body).to.equal("Game not found");
  });
});
