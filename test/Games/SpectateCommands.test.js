const dotenv = require("dotenv").config();
const chai = require("chai"),
  should = chai.should(),
  expect = chai.expect;
const db = require("../../db/db");
const redis = require("../../modules/redis");
const Game = require("../../Games/core/Game");
const User = require("../../Games/core/User");
const Socket = require("../../lib/sockets").TestSocket;
const models = require("../../db/models");
const { parseTextEffect } = require("../../shared/textEffects");

let seq = 0;

function nextId(prefix) {
  seq += 1;
  return `${prefix}sc${seq}`;
}

function makeUser(id, name) {
  return new User({
    id: id || nextId("u"),
    socket: new Socket(),
    name: name || id || "user",
    settings: {},
  });
}

function events(socket, name) {
  return socket.clientMessages.filter((message) => message.eventName === name);
}

function chatTexts(socket) {
  return events(socket, "message").map((message) => message.data.content);
}

function say(person, content, meetingId) {
  person.socket.sendToServer("speak", {
    content,
    meetingId: String(meetingId || ""),
    abilityName: "",
    abilityTarget: "",
  });
}

// The command handlers run asynchronously (permission and seat checks).
function settle() {
  return new Promise((resolve) => setTimeout(resolve, 50));
}

// Poll for the effect of a command when the machine is loaded; the fixed
// settle() above is only a heuristic.
async function waitUntil(check, timeoutMs = 2000) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function makeGame(extra) {
  extra = extra || {};
  const GameType = extra.mafia ? require("../../Games/types/Mafia/Game") : Game;
  const game = new GameType({
    id: extra.id || nextId("g"),
    hostId: extra.hostId || nextId("h"),
    settings: {
      setup: { id: "setup", total: extra.total || 3 },
      private: true,
      ranked: false,
      competitive: false,
      spectating: extra.spectating !== false,
      readyCheck: extra.readyCheck !== false,
      ...(extra.mafia ? { pregameWaitLength: 1 } : {}),
      stateLengths: { Day: 1000, Night: 1000 },
    },
    isTest: true,
  });
  await game.init();
  // isTest would start immediately when the seats fill, skipping the ready check.
  game.checkGameStart = () => {};
  return game;
}

// Starts the game without roles or states so spectator chat can be checked.
// start() refuses a short table, so the setup is sized to the players seated.
async function startBare(game) {
  game.setup.total = game.players.length;
  game.assignRoles = () => {};
  game.captureStartingFactions = () => {};
  game.gotoNextState = () => {};
  await game.start();
  game.makeMeetings();
}

function playerFor(game, user) {
  return game.players.array().filter((p) => p.user.id === user.id)[0];
}

describe("Games/SpectateCommands", function () {
  this.timeout(20000);

  before(async function () {
    await db.promise;
  });

  afterEach(async function () {
    if (this.currentGame) {
      this.currentGame.clearTimers();
      await this.currentGame.cancel();
      this.currentGame = null;
    }
  });

  async function openGame(extra) {
    await redis.client.flushdbAsync();
    const game = await makeGame(extra);
    this.currentGame = game;
    return game;
  }

  describe("Disguiser membership", function () {
    async function disguise(game) {
      const users = [makeUser(game.hostId, "disguiser"), makeUser(null, "target"), makeUser(null, "other")];
      await game.userJoin(users[0]);
      await game.userJoin(users[1]);
      await game.userJoin(users[2]);
      await startBare(game);
      const [disguiser, target, other] = users.map((user) => playerFor(game, user));
      for (const player of [disguiser, target, other]) {
        player.role = { player, name: "Test", modifier: "", revealToSelf() {}, revealToPlayer() {}, speak() {}, hear() {} };
      }
      const [disguiserSocket, targetSocket] = users.map((user) => user.socket);
      const [disguiserId, targetId] = users.map((user) => user.id);
      game.swaps = [[disguiser, target]];
      disguiser.swapIdentity(target);
      return { disguiser, target, other, disguiserId, targetId, disguiserSocket, targetSocket };
    }

    it("leaves by account during a disguise and keeps that connection left when it is undone", async function () {
      const game = await openGame.call(this);
      const { disguiser, target, disguiserId, targetId, disguiserSocket, targetSocket } = await disguise(game);
      game.finished = true;

      // The leaving connection's account, not the seat's displayed user, is
      // what the push subscription belongs to.
      const pushNotifications = require("../../modules/pushNotifications");
      const originalUnregister = pushNotifications.unregisterUser;
      const unregistered = [];
      pushNotifications.unregisterUser = (id) => unregistered.push(id);
      try {
        await game.userLeave(targetId);
      } finally {
        pushNotifications.unregisterUser = originalUnregister;
      }

      expect(unregistered).to.deep.equal([targetId]);
      expect(await redis.inGame(targetId)).to.equal(false);
      expect(await redis.inGame(disguiserId)).to.equal(game.id);
      expect(events(targetSocket, "left")).to.have.lengthOf(1);
      expect(events(disguiserSocket, "left")).to.have.lengthOf(0);

      require("../../Games/types/Mafia/Game").prototype.resetIdentities.call(game);
      expect(target.left).to.equal(true);
      expect(disguiser.left).not.to.equal(true);
      await new Promise((resolve) => setTimeout(resolve, 125));
      expect(events(targetSocket, "terminate")).to.have.lengthOf(1);
      expect(events(disguiserSocket, "terminate")).to.have.lengthOf(0);
    });

    it("reconnects to the current disguise, restores the sockets, and clears the final account on leave", async function () {
      const game = await openGame.call(this);
      const { disguiser, target, other, targetId } = await disguise(game);
      const whileDisguised = makeUser(targetId, "target");
      await game.userJoin(whileDisguised);
      expect(disguiser.socket === whileDisguised.socket).to.equal(true);
      require("../../Games/types/Mafia/Game").prototype.resetIdentities.call(game);
      const reconnected = makeUser(targetId, "target");
      await game.userJoin(reconnected);
      expect(target.socket === reconnected.socket).to.equal(true);
      expect(disguiser.socket === reconnected.socket).to.equal(false);

      game.finished = true;
      disguiser.left = other.left = true;
      // This fixture has no real winners or setup record. Verify membership
      // before and independently of the asynchronous postgame persistence.
      let cleanupStarted = false;
      game.endPostgame = () => { cleanupStarted = true; };
      await game.playerLeave(target);
      expect(cleanupStarted).to.equal(true);
      expect(await redis.inGame(targetId)).to.equal(false);

      await redis.joinGame(targetId, "next-game", false, false);
      await redis.leaveGame(targetId, game.id);
      expect(await redis.inGame(targetId)).to.equal("next-game");
    });

    it("keeps an exorcised connection spectating when the disguise is undone", async function () {
      const game = await openGame.call(this);
      const { disguiser, target, targetId, targetSocket, disguiserSocket } = await disguise(game);
      disguiser.alive = false;
      game.exorcisePlayer(disguiser);
      const [watcher] = game.spectators;

      require("../../Games/types/Mafia/Game").prototype.resetIdentities.call(game);
      expect(watcher.exorcisedPlayer === target).to.equal(true);
      expect(target.exorcised).to.equal(true);
      expect(disguiser.exorcised).to.equal(false);
      targetSocket.flushMessages();
      disguiserSocket.flushMessages();
      say(watcher, "still in spectator chat", game.spectatorMeeting.id);
      expect(chatTexts(targetSocket)).to.include("still in spectator chat");
      expect(chatTexts(disguiserSocket)).not.to.include("still in spectator chat");
      game.finished = true;
      game.currentState = -2;
      game.addStateToHistories("Postgame");
      game.openPostgameMeeting();
      expect(game.postgame.getPlayers()).not.to.include(target);
      targetSocket.flushMessages();
      say(disguiser, "shared postgame chat", game.postgame.id);
      expect(chatTexts(targetSocket)).to.deep.equal(["shared postgame chat"]);
      await game.userLeave(targetId);
      expect(game.spectators).to.have.lengthOf(0);
      expect(await redis.inGame(targetId)).to.equal(false);
    });

    it("updates the out-of-game chat lock for the account controlling the seat", async function () {
      const game = await openGame.call(this);
      const { disguiser, targetId } = await disguise(game);
      disguiser.alive = false;
      await game.syncDeadForDms(disguiser);
      expect(await redis.getDeadPlayers(game.id)).to.deep.equal([targetId]);

      disguiser.alive = true;
      await game.syncDeadForDms(disguiser);
      expect(await redis.getDeadPlayers(game.id)).to.deep.equal([]);
    });
  });

  describe("leaving", function () {
    it("tells everyone when a dead participant leaves a graveyard game", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      const watch = makeUser(null, "watch");
      await game.userJoin(host);
      await game.userJoin(other);
      await game.userJoin(watch, { spectate: true });
      await startBare(game);

      const dead = playerFor(game, other);
      dead.alive = false;
      game.graveyardParticipation = true;
      host.socket.flushMessages();
      watch.socket.flushMessages();

      game.announcePlayerLeave(dead);

      expect(chatTexts(host.socket)).to.include("other has left.");
      expect(chatTexts(watch.socket)).to.include("other has left.");
    });
  });

  describe("parsing", function () {
    it("/join and /spectate are commands, not text effects", function () {
      expect(parseTextEffect("/join")).to.equal(null);
      expect(parseTextEffect("/spectate")).to.equal(null);
      expect(parseTextEffect("/wave hi")).to.deep.equal({
        effect: "wave",
        text: "hi",
      });
    });

    it("/help lists /join and /spectate", function () {
      const commands = require("../../data/commands");
      should.exist(commands["/join"]);
      should.exist(commands["/spectate"]);
    });
  });

  describe("/join", function () {
    it("seats a pregame spectator through the take-seat path", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(watcher, { spectate: true });
      game.spectators.should.have.lengthOf(1);

      watcher.socket.flushMessages();
      say(game.spectators[0], "/join", game.pregame.id);
      await waitUntil(() => game.players.length === 2);

      game.spectators.should.have.lengthOf(0);
      game.players.should.have.lengthOf(2);
      should.exist(playerFor(game, watcher));
      (await redis.inGame(watcher.id)).should.equal(game.id);
      events(watcher.socket, "isSpectator").map((e) => e.data).should.include(false);
      events(watcher.socket, "takeSeatFailed").should.have.lengthOf(0);
      // The command itself is never sent as chat.
      chatTexts(host.socket).should.not.include("/join");
    });

    it("explains in chat when no seat is open", async function () {
      const game = await openGame.call(this, { total: 1 });
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(watcher, { spectate: true });

      watcher.socket.flushMessages();
      host.socket.flushMessages();
      say(game.spectators[0], "/join", game.pregame.id);
      await settle();

      game.spectators.should.have.lengthOf(1);
      game.players.should.have.lengthOf(1);
      chatTexts(watcher.socket).should.include(":system: No open seats.");
      events(watcher.socket, "takeSeatFailed").should.have.lengthOf(0);
      // Only the spectator who asked sees the refusal.
      chatTexts(host.socket).should.not.include(":system: No open seats.");
    });

    it("keeps the take-seat gates (a banned spectator stays spectating)", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(watcher, { spectate: true });
      game.banned[watcher.id] = true;

      watcher.socket.flushMessages();
      say(game.spectators[0], "/join", game.pregame.id);
      await settle();

      game.spectators.should.have.lengthOf(1);
      chatTexts(watcher.socket).should.include(
        ":system: You are banned from this game."
      );
    });

    it("tells a seated player they are already playing", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      await game.userJoin(host);

      host.socket.flushMessages();
      say(playerFor(game, host), "/join", game.pregame.id);
      await settle();

      game.players.should.have.lengthOf(1);
      chatTexts(host.socket).should.include(
        ":system: You are already playing in this game."
      );
    });

    it("refuses once the game has started", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(watcher, { spectate: true });
      await startBare(game);

      watcher.socket.flushMessages();
      say(game.spectators[0], "/join", game.spectatorMeeting.id);
      await settle();

      game.players.should.have.lengthOf(1);
      game.spectators.should.have.lengthOf(1);
      chatTexts(watcher.socket).should.include(
        ":system: You can only take a seat during pregame."
      );
    });
  });

  describe("/spectate", function () {
    it("moves a pregame player to spectators and frees the seat", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      await game.userJoin(host);
      await game.userJoin(other);

      host.socket.flushMessages();
      say(playerFor(game, other), "/spectate", game.pregame.id);
      await settle();

      game.players.should.have.lengthOf(1);
      game.spectators.should.have.lengthOf(1);
      game.spectators[0].user.id.should.equal(other.id);
      expect(await redis.inGame(other.id)).to.equal(false);
      should.exist(game.pregame.members[game.spectators[0].id]);
      chatTexts(host.socket).should.include("other is now spectating.");
      game.hostId.should.equal(host.id);
    });

    it("hands host to the next player when the host spectates", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      await game.userJoin(host);
      await game.userJoin(other);

      say(playerFor(game, host), "/spectate", game.pregame.id);
      await settle();

      game.spectators.should.have.lengthOf(1);
      game.spectators[0].user.id.should.equal(host.id);
      game.hostId.should.equal(other.id);
    });

    it("can /spectate and /join again on the same connection", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      await game.userJoin(host);
      await game.userJoin(other);

      say(playerFor(game, other), "/spectate", game.pregame.id);
      await settle();
      game.spectators.should.have.lengthOf(1);

      say(game.spectators[0], "/join", game.pregame.id);
      await settle();
      game.spectators.should.have.lengthOf(0);
      game.players.should.have.lengthOf(2);
      (await redis.inGame(other.id)).should.equal(game.id);
    });

    it("cancels a running ready check", async function () {
      const game = await openGame.call(this, { total: 2 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      await game.userJoin(host);
      await game.userJoin(other);
      game.startReadyCheck();
      game.isReadyCheckActive.should.equal(true);

      host.socket.flushMessages();
      say(playerFor(game, other), "/spectate", game.pregame.id);
      await settle();

      game.isReadyCheckActive.should.equal(false);
      should.not.exist(game.timers["pregameCountdown"]);
      events(host.socket, "readyCheck cancel").should.have.lengthOf(1);
      events(other.socket, "readyCheck cancel").should.have.lengthOf(0);
    });

    it("refuses the only seated player and keeps the seat", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(watcher, { spectate: true });

      host.socket.flushMessages();
      watcher.socket.flushMessages();
      say(playerFor(game, host), "/spectate", game.pregame.id);
      await settle();

      game.players.should.have.lengthOf(1);
      game.spectators.should.have.lengthOf(1);
      game.hostId.should.equal(host.id);
      (await redis.inGame(host.id)).should.equal(game.id);
      chatTexts(host.socket).should.include(
        ":system: You are the only player in this game, so you cannot move to spectators. Leave the game instead, or wait for another player to join."
      );
      // Only the player who asked sees the refusal.
      chatTexts(watcher.socket).some((t) => t.includes("only player")).should.equal(false);
    });

    it("keeps the tutorial's human seated (/spectate and ?spectate=true)", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const bot = makeUser(null, "bot");
      await game.userJoin(host);
      await game.userJoin(bot);
      // Stand-in for the tutorial controller; only resync is reached here.
      game.tutorial = { resync: () => {} };

      try {
        host.socket.flushMessages();
        say(playerFor(game, host), "/spectate", game.pregame.id);
        await settle();

        game.players.should.have.lengthOf(2);
        game.spectators.should.have.lengthOf(0);
        chatTexts(host.socket).should.include(
          ":system: You cannot move to spectators during the tutorial."
        );

        // Opening the game with ?spectate=true reconnects to the seat instead.
        const again = makeUser(host.id, host.name);
        await game.userJoin(again, { spectate: true });
        await settle();

        game.players.should.have.lengthOf(2);
        game.spectators.should.have.lengthOf(0);
        should.exist(playerFor(game, again));
        (!!playerFor(game, again).left).should.equal(false);
      } finally {
        game.tutorial = null;
      }
    });

    it("refuses when spectating is off and keeps the seat", async function () {
      const game = await openGame.call(this, { total: 3, spectating: false });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      await game.userJoin(host);
      await game.userJoin(other);

      host.socket.flushMessages();
      say(playerFor(game, host), "/spectate", game.pregame.id);
      await settle();

      game.players.should.have.lengthOf(2);
      game.spectators.should.have.lengthOf(0);
      chatTexts(host.socket).should.include(
        ":system: Spectating is not enabled for this game."
      );
    });

    it("refuses once the game has started", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      await game.userJoin(host);
      await game.userJoin(other);
      await startBare(game);

      host.socket.flushMessages();
      say(playerFor(game, host), "/spectate", game.pregame.id);
      await settle();

      game.players.should.have.lengthOf(2);
      game.spectators.should.have.lengthOf(0);
      chatTexts(host.socket).should.include(
        ":system: You can only move to spectators during pregame."
      );
    });

    it("tells a spectator they are already spectating", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(watcher, { spectate: true });

      watcher.socket.flushMessages();
      say(game.spectators[0], "/spectate", game.pregame.id);
      await settle();

      game.spectators.should.have.lengthOf(1);
      chatTexts(watcher.socket).should.include(
        ":system: You are already spectating this game."
      );
    });
  });

  describe("join hint", function () {
    const HINT =
      ":system: You are spectating. Type /join to take a seat at the table.";
    const hints = (socket) => chatTexts(socket).filter((t) => t === HINT);

    it("tells a user who joins the lobby as a spectator, once", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      host.socket.flushMessages();
      await game.userJoin(watcher, { spectate: true });
      await settle();

      hints(watcher.socket).should.have.lengthOf(1);
      hints(host.socket).should.have.lengthOf(0);
    });

    it("tells a spectator who lands in a full lobby", async function () {
      const game = await openGame.call(this, { total: 1 });
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(watcher);
      await settle();

      game.spectators.should.have.lengthOf(1);
      hints(watcher.socket).should.have.lengthOf(1);
      hints(host.socket).should.have.lengthOf(0);
    });

    it("tells a player moved to spectators by a missed ready check", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      const late = makeUser(null, "late");
      await game.userJoin(host);
      await game.userJoin(other);
      await game.userJoin(late);
      game.startReadyCheck();
      game.readyPlayers[playerFor(game, host).id] = true;
      game.readyPlayers[playerFor(game, other).id] = true;

      for (const u of [host, other, late]) u.socket.flushMessages();
      await game.failReadyCheck();
      await settle();

      game.spectators.should.have.lengthOf(1);
      game.spectators[0].user.id.should.equal(late.id);
      hints(late.socket).should.have.lengthOf(1);
      hints(host.socket).should.have.lengthOf(0);
      hints(other.socket).should.have.lengthOf(0);
    });

    it("tells a player who types /spectate", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      await game.userJoin(host);
      await game.userJoin(other);

      host.socket.flushMessages();
      other.socket.flushMessages();
      say(playerFor(game, other), "/spectate", game.pregame.id);
      await settle();

      game.spectators.should.have.lengthOf(1);
      hints(other.socket).should.have.lengthOf(1);
      hints(host.socket).should.have.lengthOf(0);
    });

    it("is not sent once the game has started", async function () {
      const game = await openGame.call(this, { total: 2 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      const early = makeUser(null, "early");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(other);
      await game.userJoin(early, { spectate: true });
      await settle();
      hints(early.socket).should.have.lengthOf(1);

      early.socket.flushMessages();
      await startBare(game);

      await game.userJoin(watcher, { spectate: true });
      await settle();

      game.spectators.should.have.lengthOf(2);
      hints(watcher.socket).should.have.lengthOf(0);
      hints(early.socket).should.have.lengthOf(0);
    });

    it("is not sent when a banned user is refused the seat and spectator entry", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      game.banned[watcher.id] = true;
      await game.userJoin(host);
      await game.userJoin(watcher, { spectate: true });
      await settle();

      // A game ban refuses spectator entry as well as the seat, so there is
      // no seat to hint at and the join hint is not sent.
      game.spectators.should.have.lengthOf(0);
      hints(watcher.socket).should.have.lengthOf(0);
    });

    it("is not sent again on reconnect or to players later", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(watcher, { spectate: true });
      await settle();
      hints(watcher.socket).should.have.lengthOf(1);

      // A refresh reconnects the same spectator on a new socket.
      const again = makeUser(watcher.id, "watcher");
      await game.userJoin(again);
      await settle();
      game.spectators.should.have.lengthOf(1);
      hints(again.socket).should.have.lengthOf(0);

      // Players reconnecting never get it.
      const hostAgain = makeUser(host.id, "host");
      await game.userJoin(hostAgain);
      await settle();
      hints(hostAgain.socket).should.have.lengthOf(0);
    });

    // A browser refresh: the old socket closes, then a new one connects.
    async function refresh(game, user, joinOptions) {
      user.socket.sendToServer("disconnected");
      const again = makeUser(user.id, user.name);
      await game.userJoin(again, joinOptions);
      await settle();
      return again;
    }

    const entriesFor = (game, userId) =>
      Object.values(game.getAllSpectatorInfo()).filter(
        (s) => s.userId === userId
      );

    for (const label of ["with ?spectate=true", "without ?spectate=true"]) {
      it(`a refresh ${label} keeps one entry and sends no second hint`, async function () {
        const game = await openGame.call(this, { total: 3 });
        const host = makeUser(game.hostId, "host");
        const watcher = makeUser(null, "watcher");
        await game.userJoin(host);
        await game.userJoin(watcher, { spectate: true });
        await settle();
        hints(watcher.socket).should.have.lengthOf(1);
        const firstId = game.spectators[0].id;

        host.socket.flushMessages();
        const opts = label.startsWith("with ") ? { spectate: true } : undefined;
        let current = watcher;
        for (let i = 0; i < 3; i++) {
          current = await refresh(game, current, opts);
          hints(current.socket).should.have.lengthOf(0);
        }

        game.spectators.should.have.lengthOf(1);
        game.spectators[0].id.should.equal(firstId);
        game.players.should.have.lengthOf(1);
        entriesFor(game, watcher.id).should.have.lengthOf(1);
        // Players see no leave/join churn for the refresh.
        events(host.socket, "spectatorCount").should.have.lengthOf(0);
        events(host.socket, "spectators").should.have.lengthOf(0);
      });
    }

    it("a reconnect after the grace time reuses the entry and sends no hint", async function () {
      const game = await openGame.call(this, { total: 3 });
      game.spectatorReconnectGraceMs = 20;
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(watcher, { spectate: true });
      await settle();
      const firstId = game.spectators[0].id;

      watcher.socket.sendToServer("disconnected");
      await settle();
      game.spectators.should.have.lengthOf(0);

      // No ?spectate=true: the remembered user id keeps them spectating.
      const again = makeUser(watcher.id, "watcher");
      await game.userJoin(again);
      await settle();

      game.spectators.should.have.lengthOf(1);
      game.players.should.have.lengthOf(1);
      game.spectators[0].id.should.equal(firstId);
      entriesFor(game, watcher.id).should.have.lengthOf(1);
      hints(again.socket).should.have.lengthOf(0);
    });

    it("tells them again after a seat and /spectate, with one entry", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(watcher, { spectate: true });
      await settle();

      say(game.spectators[0], "/join", game.pregame.id);
      await settle();
      game.spectators.should.have.lengthOf(0);

      watcher.socket.flushMessages();
      say(playerFor(game, watcher), "/spectate", game.pregame.id);
      await settle();

      game.spectators.should.have.lengthOf(1);
      hints(watcher.socket).should.have.lengthOf(1);
      entriesFor(game, watcher.id).filter((s) => s.watching).should.have.lengthOf(1);
    });
  });

  describe("missed ready check with spectating off", function () {
    const HINT =
      ":system: You are spectating. Type /join to take a seat at the table.";
    const hints = (socket) => chatTexts(socket).filter((t) => t === HINT);

    async function failLate(game, total) {
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      const late = makeUser(null, "late");
      await game.userJoin(host);
      await game.userJoin(other);
      await game.userJoin(late);
      game.players.should.have.lengthOf(total);
      game.startReadyCheck();
      game.readyPlayers[playerFor(game, host).id] = true;
      game.readyPlayers[playerFor(game, other).id] = true;

      for (const u of [host, other, late]) u.socket.flushMessages();
      await game.failReadyCheck();
      await settle();
      return { host, other, late };
    }

    it("removes the player without a penalty and they can rejoin the seat", async function () {
      const game = await openGame.call(this, { total: 3, spectating: false });
      const { host, late } = await failLate(game, 3);

      game.players.should.have.lengthOf(2);
      game.spectators.should.have.lengthOf(0);
      game.pregameSpectatorUserIds.has(late.id).should.equal(false);
      events(late.socket, "error").should.have.lengthOf(0);
      events(late.socket, "left").map((e) => e.data).should.deep.equal([
        {
          reason:
            "You were removed from the game for not readying in time. You can rejoin from the lobby.",
        },
      ]);
      events(late.socket, "readyCheck failed").should.have.lengthOf(0);
      hints(late.socket).should.have.lengthOf(0);
      chatTexts(host.socket).should.include(
        "late was removed from the game for not readying."
      );
      should.not.exist(await models.LeavePenalty.findOne({ userId: late.id }));
      expect(await redis.inGame(late.id)).to.not.equal(game.id);

      // Back through the lobby link: a seat, not a "spectating is off" error.
      const again = makeUser(late.id, "late");
      await game.userJoin(again);
      await settle();

      events(again.socket, "error").should.have.lengthOf(0);
      game.players.should.have.lengthOf(3);
      game.spectators.should.have.lengthOf(0);
      should.exist(playerFor(game, again));
      (await redis.inGame(late.id)).should.equal(game.id);
    });

    it("seats a user left counted as a spectator in a no-spectate game", async function () {
      const game = await openGame.call(this, { total: 3, spectating: false });
      game.spectatorReconnectGraceMs = 0;
      const host = makeUser(game.hostId, "host");
      const stuck = makeUser(null, "stuck");
      await game.userJoin(host);
      // What an older ready check left behind.
      game.addSpectator(stuck);
      await settle();
      hints(stuck.socket).should.have.lengthOf(0);

      stuck.socket.sendToServer("disconnected");
      await settle();
      game.spectators.should.have.lengthOf(0);
      game.pregameSpectatorUserIds.has(stuck.id).should.equal(true);

      const again = makeUser(stuck.id, "stuck");
      await game.userJoin(again);
      await settle();

      events(again.socket, "error").should.have.lengthOf(0);
      game.players.should.have.lengthOf(2);
      should.exist(playerFor(game, again));
      game.spectators.should.have.lengthOf(0);
      game.pregameSpectatorUserIds.has(stuck.id).should.equal(false);
    });

    it("seats a stuck spectator who reconnects inside the grace time", async function () {
      const game = await openGame.call(this, { total: 3, spectating: false });
      const host = makeUser(game.hostId, "host");
      const stuck = makeUser(null, "stuck");
      await game.userJoin(host);
      game.addSpectator(stuck);

      stuck.socket.sendToServer("disconnected");
      const again = makeUser(stuck.id, "stuck");
      await game.userJoin(again);
      await settle();

      events(again.socket, "error").should.have.lengthOf(0);
      game.players.should.have.lengthOf(2);
      should.exist(playerFor(game, again));
      game.spectators.should.have.lengthOf(0);
    });

    it("still refuses ?spectate=true when spectating is off", async function () {
      const game = await openGame.call(this, { total: 3, spectating: false });
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(watcher, { spectate: true });
      await settle();

      events(watcher.socket, "error").map((e) => e.data).should.deep.equal([
        "Spectating is not enabled for this game",
      ]);
      game.players.should.have.lengthOf(1);
      game.spectators.should.have.lengthOf(0);
    });

    it("spectating on: the player still moves to spectators and stays there", async function () {
      const game = await openGame.call(this, { total: 3 });
      game.spectatorReconnectGraceMs = 0;
      const { late } = await failLate(game, 3);

      game.players.should.have.lengthOf(2);
      game.spectators.should.have.lengthOf(1);
      game.spectators[0].user.id.should.equal(late.id);
      events(late.socket, "error").should.have.lengthOf(0);
      events(late.socket, "left").should.have.lengthOf(0);
      events(late.socket, "readyCheck failed").should.have.lengthOf(1);
      hints(late.socket).should.have.lengthOf(1);

      late.socket.sendToServer("disconnected");
      await settle();
      const again = makeUser(late.id, "late");
      await game.userJoin(again);
      await settle();

      game.players.should.have.lengthOf(2);
      game.spectators.should.have.lengthOf(1);
      game.spectators[0].user.id.should.equal(late.id);
    });
  });

  describe("spectators list", function () {
    it("marks only current spectators as watching", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const a = makeUser(null, "a");
      const b = makeUser(null, "b");
      await game.userJoin(host);
      await game.userJoin(a, { spectate: true });
      await game.userJoin(b, { spectate: true });

      const watchingNames = () =>
        Object.values(game.getAllSpectatorInfo())
          .filter((s) => s.watching)
          .map((s) => s.name)
          .sort();

      watchingNames().should.deep.equal(["a", "b"]);

      say(game.spectators[0], "/join", game.pregame.id);
      await settle();
      watchingNames().should.deep.equal(["b"]);
      // The seated player's old entry is kept for chat names, not listed.
      Object.values(game.getAllSpectatorInfo())
        .map((s) => s.name)
        .should.include("a");
    });

    const latestSpectators = (socket) => {
      const sent = events(socket, "spectators");
      return sent.length ? sent[sent.length - 1].data : null;
    };
    const names = (info) =>
      Object.values(info || {})
        .map((s) => s.name)
        .sort();
    const watching = (info) =>
      Object.values(info || {})
        .filter((s) => s.watching)
        .map((s) => s.name)
        .sort();

    it("everyone gets the list in pregame, players and spectators", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      host.socket.flushMessages();
      await game.userJoin(watcher, { spectate: true });

      names(latestSpectators(host.socket)).should.deep.equal(["watcher"]);
      latestSpectators(host.socket)[game.spectators[0].id].watching.should.equal(
        true
      );
      watching(latestSpectators(watcher.socket)).should.deep.equal(["watcher"]);
    });

    it("after the start players get no names, spectators get the full list", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      const third = makeUser(null, "third");
      const early = makeUser(null, "early");
      await game.userJoin(host);
      await game.userJoin(other);
      await game.userJoin(third);
      await game.userJoin(early, { spectate: true });
      await startBare(game);

      host.socket.flushMessages();
      early.socket.flushMessages();
      const late = makeUser(null, "late");
      await game.userJoin(late, { spectate: true });

      // Players only hear the count change.
      events(host.socket, "spectators").should.have.lengthOf(0);
      events(host.socket, "spectatorCount")
        .map((e) => e.data)
        .should.include(2);
      // Spectators get everyone watching.
      watching(latestSpectators(early.socket)).should.deep.equal(["early", "late"]);
      watching(latestSpectators(late.socket)).should.deep.equal(["early", "late"]);

      // A spectator leaving: players hear nothing but the count.
      host.socket.flushMessages();
      early.socket.flushMessages();
      game.removeSpectator(
        game.spectators.filter((s) => s.user.id === late.id)[0]
      );
      events(host.socket, "spectators").should.have.lengthOf(0);
      watching(latestSpectators(early.socket)).should.deep.equal(["early"]);
    });

    it("a player reconnecting after the start gets only pregame speakers, all watching false", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      const talker = makeUser(null, "talker");
      const quiet = makeUser(null, "quiet");
      await game.userJoin(host);
      await game.userJoin(other);
      await game.userJoin(talker, { spectate: true });
      await game.userJoin(quiet, { spectate: true });
      const talkerSpectator = game.spectators.filter(
        (s) => s.user.id === talker.id
      )[0];
      say(talkerSpectator, "hi from the rail", game.pregame.id);
      await settle();
      await startBare(game);

      const player = playerFor(game, host);
      const info = game.getSpectatorInfoFor(player);
      names(info).should.deep.equal(["talker"]);
      expect(info[talkerSpectator.id].watching).to.equal(false);

      // Spectators still get everyone watching.
      watching(game.getSpectatorInfoFor(talkerSpectator)).should.deep.equal([
        "quiet",
        "talker",
      ]);

      // What the reconnecting player's socket is sent.
      const hostAgain = makeUser(host.id, "host");
      await game.userJoin(hostAgain);
      await settle();
      const sent = latestSpectators(hostAgain.socket);
      names(sent).should.deep.equal(["talker"]);
      Object.values(sent)
        .map((s) => s.watching)
        .should.deep.equal([false]);
    });

    it("a player who is out of the game gets the full list", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(other);
      await game.userJoin(watcher, { spectate: true });
      await startBare(game);

      host.socket.flushMessages();
      other.socket.flushMessages();
      game.exorcisePlayer(playerFor(game, other));

      watching(latestSpectators(other.socket)).should.include("watcher");
      events(host.socket, "spectators").should.have.lengthOf(0);
    });
  });

  describe("spectator chat visibility", function () {
    it("players in the game never receive spectator chat", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      const watcher = makeUser(null, "watcher");
      const watcher2 = makeUser(null, "watcher2");
      await game.userJoin(host);
      await game.userJoin(other);
      await game.userJoin(watcher, { spectate: true });
      await game.userJoin(watcher2, { spectate: true });

      host.socket.flushMessages();
      other.socket.flushMessages();
      await startBare(game);

      // Players are never sent the spectator meeting.
      const meetingNames = (socket) =>
        events(socket, "meeting").map((e) => e.data.name);
      meetingNames(host.socket).should.not.include("Spectator Meeting");
      meetingNames(other.socket).should.not.include("Spectator Meeting");
      meetingNames(watcher.socket).should.include("Spectator Meeting");

      host.socket.flushMessages();
      other.socket.flushMessages();
      watcher.socket.flushMessages();
      watcher2.socket.flushMessages();

      const spectator = game.spectators.filter(
        (s) => s.user.id === watcher.id
      )[0];
      say(spectator, "spec only", game.spectatorMeeting.id);

      chatTexts(watcher.socket).should.deep.equal(["spec only"]);
      chatTexts(watcher2.socket).should.deep.equal(["spec only"]);
      chatTexts(host.socket).should.not.include("spec only");
      chatTexts(other.socket).should.not.include("spec only");

      // A player cannot post into spectator chat either.
      say(playerFor(game, host), "player in spec chat", game.spectatorMeeting.id);
      chatTexts(watcher.socket).should.not.include("player in spec chat");
      game.spectatorMeeting.messages
        .map((m) => m.content)
        .should.not.include("player in spec chat");
    });

    it("a player who is out of the game reads and writes spectator chat", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(other);
      await game.userJoin(watcher, { spectate: true });
      await startBare(game);

      game.exorcisePlayer(playerFor(game, other));
      const outSpectator = game.spectators.filter(
        (s) => s.user.id === other.id
      )[0];
      should.exist(game.spectatorMeeting.members[outSpectator.id]);

      host.socket.flushMessages();
      other.socket.flushMessages();
      watcher.socket.flushMessages();

      const spectator = game.spectators.filter(
        (s) => s.user.id === watcher.id
      )[0];
      say(spectator, "hello out", game.spectatorMeeting.id);
      chatTexts(other.socket).should.include("hello out");
      chatTexts(host.socket).should.not.include("hello out");

      game.spectatorMeeting.speak({ sender: outSpectator, content: "from out" });
      chatTexts(watcher.socket).should.include("from out");
      chatTexts(host.socket).should.not.include("from out");
    });

    function quoteInto(meeting, sender, message, fromMeeting, fromState) {
      meeting.quote(sender, {
        messageId: message.id,
        toMeetingId: meeting.id,
        fromMeetingId: (fromMeeting || meeting).id,
        fromState: String(fromState),
        messageContent: message.content,
      });
    }

    function heard(socket) {
      return socket.clientMessages
        .filter((m) => m.eventName === "message" || m.eventName === "quote")
        .map((m) =>
          m.eventName === "quote" ? `quote:${m.data.messageId}` : m.data.content
        );
    }

    // Builds the same public room for day and dusk so the spectator parity
    // assertions compare like for like. Uses a Mafia game so the real
    // spectatorMeetFilter decides which rooms are watchable.
    async function openPublicChat(ctx, name) {
      const Meeting = require("../../Games/core/Meeting");
      const game = await openGame.call(ctx, { mafia: true });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      const third = makeUser(null, "third");
      const watch = makeUser(null, "watch");
      for (const user of [host, other, third]) await game.userJoin(user);
      await game.userJoin(watch, { spectate: true });
      await startBare(game);
      game.currentState = 0;
      game.addStateToHistories(name == "Village Dusk" ? "Dusk" : "Day");
      // makeMeetings gives each state its own spectator meeting.
      const SpectatorMeeting = require("../../Games/core/SpectatorMeeting");
      game.spectatorMeeting = game.createMeeting(SpectatorMeeting);
      for (const spectator of game.spectators)
        game.spectatorMeeting.join(spectator);
      game.spectatorMeeting.init();

      const room = game.createMeeting(Meeting, name);
      room.group = true;
      room.speech = true;
      for (const player of game.players) room.join(player);
      room.init();
      game.sendMeetings();
      return {
        game,
        room,
        users: [host, other, third, watch],
        players: game.players.array(),
        watcher: game.spectators[0],
        watchSocket: watch.socket,
      };
    }

    it("delivers pregame messages and quotes once to spectators", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(watcher, { spectate: true });
      const player = playerFor(game, host);
      const spectator = game.spectators[0];

      host.socket.flushMessages();
      watcher.socket.flushMessages();
      game.pregame.speak({ sender: player, content: "from host" });
      game.pregame.speak({ sender: spectator, content: "from spec" });
      const [m1, m2] = game.pregame.messages;
      quoteInto(game.pregame, player, m2, null, -1);
      quoteInto(game.pregame, spectator, m1, null, -1);

      const expected = ["from host", "from spec", `quote:${m2.id}`, `quote:${m1.id}`];
      heard(watcher.socket).should.deep.equal(expected);
      heard(host.socket).should.deep.equal(expected);

      // Quotes carry their own id so the client can drop a repeat.
      const quotes = events(watcher.socket, "quote");
      should.exist(quotes[0].data.id);
      quotes[0].data.id.should.not.equal(quotes[1].data.id);
    });

    it("delivers in-game quotes once and keeps spectator quotes from players", async function () {
      const Meeting = require("../../Games/core/Meeting");
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      const watcher = makeUser(null, "watcher");
      const watcher2 = makeUser(null, "watcher2");
      await game.userJoin(host);
      await game.userJoin(other);
      await game.userJoin(watcher, { spectate: true });
      await game.userJoin(watcher2, { spectate: true });
      await startBare(game);

      const village = game.createMeeting(Meeting, "Village");
      village.group = true;
      village.speech = true;
      village.voting = false;
      for (const p of game.players) village.join(p);
      village.init();

      const [p1, p2] = game.players.array();
      const s1 = game.spectators.filter((s) => s.user.id === watcher.id)[0];
      const s2 = game.spectators.filter((s) => s.user.id === watcher2.id)[0];
      for (const u of [host, other, watcher, watcher2]) u.socket.flushMessages();

      village.speak({ sender: p1, content: "village talk" });
      game.spectatorMeeting.speak({ sender: s1, content: "spec talk" });
      const vm = village.messages[0];
      const sm = game.spectatorMeeting.messages[0];
      quoteInto(village, p2, vm, null, game.currentState);
      quoteInto(game.spectatorMeeting, s2, sm, null, game.currentState);
      quoteInto(game.spectatorMeeting, s2, vm, village, game.currentState);

      const spectatorView = [
        "village talk",
        "spec talk",
        `quote:${vm.id}`,
        `quote:${sm.id}`,
        `quote:${vm.id}`,
      ];
      heard(watcher.socket).should.deep.equal(spectatorView);
      heard(watcher2.socket).should.deep.equal(spectatorView);
      // Players get the village message and quote once, no spectator chat.
      heard(host.socket).should.deep.equal(["village talk", `quote:${vm.id}`]);
      heard(other.socket).should.deep.equal(["village talk", `quote:${vm.id}`]);
    });

    it("blocks faction references in Village but allows the same references in a later faction chat", async function () {
      const Meeting = require("../../Games/core/Meeting");
      const game = await openGame.call(this, { mafia: true });
      const sender = makeUser(game.hostId, "sender");
      const teammate = makeUser(null, "teammate");
      const outsider = makeUser(null, "outsider");
      for (const user of [sender, teammate, outsider]) await game.userJoin(user);
      await startBare(game);

      game.currentState = 0;
      game.addStateToHistories("Night");
      const faction = game.createMeeting(Meeting, "Mafia Meeting");
      faction.speech = true;
      for (const user of [sender, teammate]) faction.join(playerFor(game, user));
      const fromState = game.currentState;
      say(playerFor(game, sender), "private original", faction.id);
      const [original] = faction.messages;
      expect(chatTexts(teammate.socket)).to.include("private original");
      expect(chatTexts(outsider.socket)).not.to.include("private original");

      game.currentState = 1;
      game.addStateToHistories("Day");
      const village = game.createMeeting(Meeting, "Village");
      village.speech = true;
      for (const player of game.players) village.join(player);
      const reference = { messageId: original.id, fromMeetingId: faction.id, fromState, toMeetingId: village.id };
      for (const user of [sender, teammate, outsider]) user.socket.flushMessages();

      teammate.socket.sendToServer("quote", { ...reference });
      await new Promise((resolve) => setTimeout(resolve, 100));
      teammate.socket.sendToServer("reply", {
        quote: { ...reference },
        message: { content: "a private draft", meetingId: village.id },
      });
      expect(chatTexts(teammate.socket).filter((text) => text.includes("private to a different audience"))).to.have.lengthOf(2);
      expect(heard(outsider.socket)).to.deep.equal([]);
      expect(village.messages).to.have.lengthOf(0);
      outsider.socket.sendToServer("reply", {
        quote: { ...reference },
        message: { content: "reply without the original", meetingId: village.id },
      });
      expect(heard(outsider.socket)).to.deep.equal([]);

      const separate = game.createMeeting(Meeting, "Separate private chat");
      separate.speech = true;
      for (const user of [sender, teammate]) separate.join(playerFor(game, user));
      sender.socket.sendToServer("reply", {
        quote: { ...reference, toMeetingId: separate.id },
        message: { content: "cross-room reply", meetingId: separate.id },
      });
      expect(separate.messages).to.have.lengthOf(0);
      expect(chatTexts(sender.socket).some((text) => text.includes("private to a different audience")))
        .to.equal(true);

      game.currentState = 2;
      game.addStateToHistories("Night");
      const laterFaction = game.createMeeting(Meeting, "Mafia Meeting");
      laterFaction.speech = true;
      for (const user of [sender, teammate]) laterFaction.join(playerFor(game, user));
      await new Promise((resolve) => setTimeout(resolve, 160));
      teammate.socket.flushMessages();
      teammate.socket.sendToServer("reply", {
        quote: { ...reference, toMeetingId: laterFaction.id },
        message: { content: "reply to the faction", meetingId: laterFaction.id },
      });
      expect(heard(teammate.socket)).to.deep.equal([`quote:${original.id}`, "reply to the faction"]);
      expect(heard(outsider.socket)).to.deep.equal([]);
    });

    it("blocks both quote and reply from private non-Mafia chat to a public day", async function () {
      const Meeting = require("../../Games/core/Meeting");
      const game = await openGame.call(this, { mafia: true });
      const host = makeUser(game.hostId, "host");
      const member = makeUser(null, "cult member");
      const town = makeUser(null, "town");
      const watch = makeUser(null, "watch");
      for (const user of [host, member, town]) await game.userJoin(user);
      await game.userJoin(watch, { spectate: true });
      await startBare(game);

      game.currentState = 0;
      game.addStateToHistories("Night");
      const cult = game.createMeeting(Meeting, "Cult Meeting");
      cult.speech = true;
      for (const user of [host, member]) cult.join(playerFor(game, user));
      cult.speak({ sender: playerFor(game, host), content: "private cult line" });
      const [original] = cult.messages;

      game.currentState = 1;
      game.addStateToHistories("Day");
      const village = game.createMeeting(Meeting, "Village");
      village.speech = true;
      for (const player of game.players) village.join(player);
      for (const user of [host, member, town, watch]) user.socket.flushMessages();
      const reference = {
        messageId: original.id, fromMeetingId: cult.id, fromState: 0, toMeetingId: village.id,
      };
      host.socket.sendToServer("quote", { ...reference });
      member.socket.sendToServer("reply", {
        quote: { ...reference },
        message: { content: "should stay in the draft", meetingId: village.id },
      });

      expect(village.messages).to.have.lengthOf(0);
      for (const user of [host, member])
        expect(chatTexts(user.socket).filter((text) => text.includes("private to a different audience")))
          .to.have.lengthOf(1);
      for (const user of [town, watch]) expect(heard(user.socket)).to.deep.equal([]);
    });

    it("allows quotes and replies to a previous public day", async function () {
      const Meeting = require("../../Games/core/Meeting");
      const game = await openGame.call(this, { mafia: true });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      const watch = makeUser(null, "watch");
      for (const user of [host, other]) await game.userJoin(user);
      await game.userJoin(watch, { spectate: true });
      await startBare(game);

      const makeDay = (state) => {
        game.currentState = state;
        game.addStateToHistories("Day");
        const room = game.createMeeting(Meeting, "Village");
        room.speech = true;
        for (const player of game.players) room.join(player);
        return room;
      };
      const first = makeDay(0);
      say(host, "previous day public line", first.id);
      const [original] = first.messages;
      const second = makeDay(1);
      const reference = {
        messageId: original.id, fromMeetingId: first.id, fromState: 0, toMeetingId: second.id,
      };
      for (const user of [host, other, watch]) user.socket.flushMessages();
      quoteInto(second, playerFor(game, host), original, first, 0);
      other.socket.sendToServer("reply", {
        quote: { ...reference },
        message: { content: "reply from later day", meetingId: second.id },
      });
      for (const user of [host, other, watch]) {
        expect(heard(user.socket)).to.deep.equal([
          `quote:${original.id}`, `quote:${original.id}`, "reply from later day",
        ]);
      }
    });

    for (const name of ["Village", "Village Dusk"]) {
      it(`shows ${name} chat and typing to spectators`, async function () {
        const { game, room, players, watchSocket, users } = await openPublicChat(
          this,
          name
        );
        expect(game.isSpectatorMeeting(room)).to.equal(true);
        expect(events(watchSocket, "meeting").map((e) => e.data.name)).to.include(name);
        for (const user of users) user.socket.flushMessages();

        const [speaker] = players;
        room.speak({ sender: speaker, content: "public line" });
        expect(heard(watchSocket)).to.deep.equal(["public line"]);
        const history = game.spectatorHistory.getHistoryInfo()[game.currentState];
        expect(Object.values(history.meetings).map((m) => m.name)).to.include(name);
        expect(room.getPlayerMessages("spectator").map((m) => m.content)).to.deep.equal([
          "public line",
        ]);

        speaker.socket.sendToServer("typing", { meetingId: room.id, isTyping: true });
        speaker.socket.sendToServer("typing", { meetingId: room.id, isTyping: false });
        expect(events(watchSocket, "typing").map((e) => e.data)).to.deep.equal([
          { playerId: speaker.id, meetingId: room.id },
          { playerId: speaker.id, meetingId: null },
        ]);

        // Dead chat keeps its own audience in both day and dusk.
        const dead = players[1];
        dead.alive = false;
        for (const user of users) user.socket.flushMessages();
        room.speak({ sender: dead, content: "dead line" });
        expect(heard(watchSocket)).not.to.include("dead line");
        game.isTalkingDead = () => true;
        room.speak({ sender: dead, content: "dead line with talking dead" });
        expect(heard(watchSocket)).not.to.include("dead line with talking dead");
      });
    }

    for (const name of ["Village", "Village Dusk"]) {
      it(`lets spectators quote and reply to ${name} chat like day chat`, async function () {
        const { game, room, players, watcher, watchSocket, users } =
          await openPublicChat(this, name);
        room.speak({ sender: players[0], content: "public original" });
        const [original] = room.messages;
        const reference = {
          messageId: original.id,
          fromMeetingId: room.id,
          fromState: game.currentState,
          messageContent: "not the original",
        };
        for (const user of users) user.socket.flushMessages();

        quoteInto(game.spectatorMeeting, watcher, original, room, game.currentState);
        watcher.socket.sendToServer("reply", {
          quote: { ...reference, toMeetingId: game.spectatorMeeting.id },
          message: { content: "spectator reply", meetingId: game.spectatorMeeting.id },
        });
        expect(heard(watchSocket)).to.deep.equal([
          `quote:${original.id}`,
          `quote:${original.id}`,
          "spectator reply",
        ]);
        for (const user of users.slice(0, 3))
          expect(heard(user.socket)).not.to.include("spectator reply");

        // A later public day can quote and reply to the same line.
        game.currentState = 1;
        game.addStateToHistories("Day");
        const Meeting = require("../../Games/core/Meeting");
        const later = game.createMeeting(Meeting, "Village");
        later.speech = true;
        for (const player of players) later.join(player);
        later.init();
        game.sendMeetings();
        for (const user of users) user.socket.flushMessages();
        quoteInto(later, players[1], original, room, 0);
        players[1].socket.sendToServer("reply", {
          quote: { ...reference, toMeetingId: later.id },
          message: { content: "reply from later day", meetingId: later.id },
        });
        for (const user of users) {
          expect(heard(user.socket)).to.deep.equal([
            `quote:${original.id}`,
            `quote:${original.id}`,
            "reply from later day",
          ]);
        }
      });
    }

    for (const name of ["Village", "Village Dusk"]) {
      it(`shows a leaked ${name} whisper to spectators but not a private one`, async function () {
        const { game, room, players, watchSocket, users } = await openPublicChat(
          this,
          name
        );
        const [sender, recipient] = players;
        game.isWhispers = () => true;
        for (const user of users) user.socket.flushMessages();

        game.getWhisperLeakChance = () => 0;
        room.speak({
          sender,
          content: "private line",
          abilityName: "Whisper",
          abilityTarget: recipient.id,
        });
        game.getWhisperLeakChance = () => 100;
        room.speak({
          sender,
          content: "leaked line",
          abilityName: "Whisper",
          abilityTarget: recipient.id,
          forceLeak: true,
        });

        expect(heard(recipient.socket)).to.deep.equal(["private line", "leaked line"]);
        expect(heard(watchSocket)).to.deep.equal(["leaked line"]);
      });
    }

    it("shows a leaked whisper to spectators but not a private one", async function () {
      const Meeting = require("../../Games/core/Meeting");
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      const third = makeUser(null, "third");
      const watch = makeUser(null, "watch");
      await game.userJoin(host);
      await game.userJoin(other);
      await game.userJoin(third);
      await game.userJoin(watch, { spectate: true });
      await startBare(game);

      const room = game.createMeeting(Meeting, "Village");
      room.group = true;
      room.speech = true;
      for (const player of game.players) room.join(player);
      const [sender, recipient] = game.players.array();
      const watcher = game.spectators[0];
      game.isWhispers = () => true;
      for (const user of [host, other, third, watch]) user.socket.flushMessages();

      game.getWhisperLeakChance = () => 0;
      room.speak({
        sender,
        content: "private line",
        abilityName: "Whisper",
        abilityTarget: recipient.id,
      });
      game.getWhisperLeakChance = () => 100;
      room.speak({
        sender,
        content: "leaked line",
        abilityName: "Whisper",
        abilityTarget: recipient.id,
        forceLeak: true,
      });

      heard(recipient.socket).should.deep.equal(["private line", "leaked line"]);
      // The private whisper reached two of three members, so spectators do
      // not see it. The leaked one reached the whole meeting.
      heard(watcher.socket).should.deep.equal(["leaked line"]);
    });

    it("pregame chat stays shared between players and spectators", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(watcher, { spectate: true });

      host.socket.flushMessages();
      watcher.socket.flushMessages();
      say(game.spectators[0], "pregame hello", game.pregame.id);
      say(playerFor(game, host), "host hello", game.pregame.id);

      chatTexts(host.socket).should.include("pregame hello");
      chatTexts(watcher.socket).should.include("host hello");
      should.not.exist(game.spectatorMeeting);
    });

    it("shares live dead-player typing with dead chat members only, including the sender", async function () {
      const Meeting = require("../../Games/core/Meeting");
      const game = await openGame.call(this, { total: 4 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      const peer = makeUser(null, "dead peer");
      const outside = makeUser(null, "dead outside room");
      const watch = makeUser(null, "watch");
      await game.userJoin(host);
      await game.userJoin(other);
      await game.userJoin(peer);
      await game.userJoin(outside);
      await game.userJoin(watch, { spectate: true });
      await startBare(game);
      const live = playerFor(game, host);
      const dead = playerFor(game, other);
      const deadPeer = playerFor(game, peer);
      dead.alive = false;
      deadPeer.alive = false;
      playerFor(game, outside).alive = false;
      const room = game.createMeeting(Meeting, "Village");
      room.speech = true;
      room.join(live);
      room.join(dead, { speakDead: true });
      room.join(deadPeer, { speakDead: true });
      for (const user of [host, other, peer, outside, watch]) user.socket.flushMessages();

      const type = (person, meeting, isTyping = true) => person.socket.sendToServer("typing", {
        meetingId: meeting.id, isTyping,
      });
      type(live, room);
      type(dead, room);
      type(dead, room, false);
      type(live, room, false);
      for (const user of [host, watch]) {
        expect(events(user.socket, "typing").map((e) => e.data)).to.deep.equal([
          { playerId: live.id, meetingId: room.id },
          { playerId: live.id, meetingId: null },
        ]);
      }
      for (const user of [other, peer]) {
        expect(events(user.socket, "typing").map((e) => e.data)).to.deep.equal([
          { playerId: live.id, meetingId: room.id },
          { playerId: dead.id, meetingId: room.id },
          { playerId: dead.id, meetingId: null },
          { playerId: live.id, meetingId: null },
        ]);
      }
      expect(events(outside.socket, "typing")).to.have.lengthOf(0);
      watch.socket.flushMessages();
      game.spectatorMeetFilter[room.name] = false;
      type(live, room);
      expect(events(watch.socket, "typing")).to.have.lengthOf(0);
    });

    it("keeps live faction typing inside the meeting except for the authorized developer view", async function () {
      const Meeting = require("../../Games/core/Meeting");
      const game = await openGame.call(this, { total: 4, mafia: true });
      const host = makeUser(game.hostId, "faction sender");
      const teammate = makeUser(null, "faction teammate");
      const livingOutsider = makeUser(null, "living outsider");
      const deadOutsider = makeUser(null, "dead outsider");
      const watch = makeUser(null, "normal spectator");
      const developer = makeUser(null, "developer spectator");
      for (const user of [host, teammate, livingOutsider, deadOutsider]) await game.userJoin(user);
      await game.userJoin(watch, { spectate: true });
      await game.userJoin(developer, { spectate: true });
      await startBare(game);
      playerFor(game, deadOutsider).alive = false;
      // Eligibility for the developer view is covered separately. Check that
      // the privileged receiver is the only spectator receiving these events.
      game.findSpectator(developer).omniscient = true;

      const sender = playerFor(game, host);
      for (const name of ["Mafia Meeting", "Cult Meeting"]) {
        const room = game.createMeeting(Meeting, name);
        room.speech = true;
        room.join(sender);
        room.join(playerFor(game, teammate));
        expect(game.isSpectatorMeeting(room)).not.to.equal(true);
        for (const user of [host, teammate, livingOutsider, deadOutsider, watch, developer])
          user.socket.flushMessages();

        host.socket.sendToServer("typing", { meetingId: room.id, isTyping: true });
        host.socket.sendToServer("typing", { meetingId: room.id, isTyping: false });
        const line = `private night line in ${name}`;
        room.speak({ sender, content: line });
        const expected = [
          { playerId: sender.id, meetingId: room.id },
          { playerId: sender.id, meetingId: null },
        ];
        for (const user of [host, teammate, developer]) {
          expect(events(user.socket, "typing").map(({ data }) => data)).to.deep.equal(expected);
          expect(chatTexts(user.socket)).to.include(line);
        }
        for (const user of [livingOutsider, deadOutsider, watch]) {
          expect(events(user.socket, "typing"), user.name).to.have.lengthOf(0);
          expect(chatTexts(user.socket)).not.to.include(line);
        }
      }
    });

    it("shares spectator typing in pregame and postgame but keeps it private during live play", async function () {
      const game = await openGame.call(this);
      const host = makeUser(game.hostId, "host");
      const watch = makeUser(null, "watch");
      const peer = makeUser(null, "peer");
      await game.userJoin(host);
      await game.userJoin(watch, { spectate: true });
      await game.userJoin(peer, { spectate: true });
      const watcher = game.spectators[0];
      const packets = (user) => events(user.socket, "typing").map((e) => e.data);
      const type = (meeting, isTyping) => watch.socket.sendToServer("typing", {
        meetingId: meeting.id, isTyping,
      });
      const checkAudience = (meeting, visibleToPlayers = false) => {
        for (const user of [host, watch, peer]) user.socket.flushMessages();
        type(meeting, true);
        type(meeting, false);
        const expected = [
          { playerId: watcher.id, meetingId: meeting.id },
          { playerId: watcher.id, meetingId: null },
        ];
        expect(packets(peer)).to.deep.equal(expected);
        expect(packets(watch)).to.deep.equal(expected);
        expect(packets(host)).to.deep.equal(visibleToPlayers ? expected : []);
      };

      checkAudience(game.pregame, true);
      await startBare(game);
      checkAudience(game.spectatorMeeting);
      peer.socket.flushMessages();
      type(game.pregame, true);
      expect(packets(peer)).to.deep.equal([]);

      game.finished = true;
      game.currentState = -2;
      game.addStateToHistories("Postgame");
      game.openPostgameMeeting();
      checkAudience(game.postgame, true);
    });

    it("shows typing to a lone spectator during live play", async function () {
      const game = await openGame.call(this);
      const host = makeUser(game.hostId, "host");
      const watch = makeUser(null, "watch");
      await game.userJoin(host);
      await game.userJoin(watch, { spectate: true });
      await startBare(game);

      host.socket.flushMessages();
      watch.socket.flushMessages();
      const [watcher] = game.spectators;
      const meetingId = game.spectatorMeeting.id;
      watch.socket.sendToServer("typing", { meetingId, isTyping: true });
      expect(events(watch.socket, "typing").map(({ data }) => data))
        .to.deep.equal([{ playerId: watcher.id, meetingId }]);
      expect(events(host.socket, "typing")).to.have.lengthOf(0);
    });

    it("clears a spectator’s typing when their socket disconnects", async function () {
      const game = await openGame.call(this);
      const host = makeUser(game.hostId, "host");
      const watch = makeUser(null, "watch");
      const peer = makeUser(null, "peer");
      await game.userJoin(host);
      await game.userJoin(watch, { spectate: true });
      await game.userJoin(peer, { spectate: true });
      await startBare(game);

      const [watcher] = game.spectators;
      const meetingId = game.spectatorMeeting.id;
      peer.socket.flushMessages();
      watch.socket.sendToServer("typing", { meetingId, isTyping: true });
      watch.socket.sendToServer("disconnected");
      expect(events(peer.socket, "typing").map(({ data }) => data)).to.deep.equal([
        { playerId: watcher.id, meetingId },
        { playerId: watcher.id, meetingId: null },
      ]);
    });

    it("keeps an exorcised player in spectator chat when they reconnect", async function () {
      const game = await openGame.call(this);
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      await game.userJoin(host);
      await game.userJoin(other);
      await startBare(game);

      const player = playerFor(game, other);
      player.alive = false;
      // An anonymous seat keeps its account id on the connection, not in its
      // visible profile. The conversion must preserve the visible name.
      const accountId = other.id;
      player.name = "Masked";
      player.anonId = "deck-profile";
      delete player.user.id;
      game.exorcisePlayer(player);
      const [spectator] = game.spectators;
      expect(spectator.getPlayerInfo().name).to.equal("Masked");
      expect(spectator.getPlayerInfo().userId).to.equal(undefined);
      const refreshed = makeUser(accountId, "other");
      await game.userJoin(refreshed, { spectate: true });
      expect(spectator.socket === refreshed.socket).to.equal(true);
      expect(game.spectators).to.have.lengthOf(1);
      expect(events(refreshed.socket, "isSpectator")).to.have.lengthOf(1);
      expect(spectator.getPlayerInfo().name).to.equal("Masked");

      const meetingId = game.spectatorMeeting.id;
      say(spectator, "still spectating", meetingId);
      expect(chatTexts(refreshed.socket)).to.include("still spectating");
      expect(chatTexts(host.socket)).not.to.include("still spectating");

      // Also cover reconnects after the old spectator entry has expired.
      game.removeSpectator(spectator, { forget: false });
      const rejoined = makeUser(accountId, "other");
      await game.userJoin(rejoined);
      expect(game.spectators).to.have.lengthOf(1);
      expect(game.spectators[0].id).to.equal(spectator.id);
      expect(game.spectators[0].socket === rejoined.socket).to.equal(true);
      expect(game.spectators[0].getPlayerInfo().name).to.equal("Masked");
      expect(events(rejoined.socket, "isSpectator")).to.have.lengthOf(1);

      await game.userLeave(accountId);
      expect(game.spectators).to.have.lengthOf(0);
      expect(await redis.inGame(accountId)).to.equal(false);
      expect(events(rejoined.socket, "left")).to.have.lengthOf(1);
    });

    it("updates postgame chat membership on a late join, reconnect, and leave", async function () {
      const game = await openGame.call(this);
      const host = makeUser(game.hostId, "host");
      await game.userJoin(host);
      await startBare(game);
      game.finished = true;
      game.currentState = -2;
      game.addStateToHistories("Postgame");
      game.openPostgameMeeting();

      const rosterUpdates = (user) => events(user.socket, "members")
        .filter(({ data }) => data.meetingId === game.postgame.id)
        .map(({ data }) => data.members.map(({ id }) => id));
      const hostId = playerFor(game, host).id;
      host.socket.flushMessages();
      const watcher = makeUser(null, "watcher");
      await game.userJoin(watcher, { spectate: true });
      const spectatorId = game.spectators[0].id;
      expect(rosterUpdates(host)).to.deep.equal([[hostId, spectatorId]]);

      const refreshed = makeUser(watcher.id, "watcher");
      await game.userJoin(refreshed, { spectate: true });
      const meeting = events(refreshed.socket, "meeting").find(({ data }) => data.id === game.postgame.id);
      expect(meeting?.data.canTalk).to.equal(true);
      expect(rosterUpdates(host)).to.deep.equal([[hostId, spectatorId]]);

      const peer = makeUser(null, "peer");
      await game.userJoin(peer, { spectate: true });
      const peerId = game.spectators[1].id;
      host.socket.flushMessages();
      game.spectators[1].leaveGame();
      expect(rosterUpdates(host)).to.deep.equal([[hostId, spectatorId]]);
      expect(game.postgame.members[peerId]).to.equal(undefined);

      game.endPostgame = () => {};
      await game.playerLeave(playerFor(game, host));
      expect(rosterUpdates(refreshed).at(-1)).to.deep.equal([spectatorId]);
    });

    it("preserves a private postgame whisper on refresh without sharing its reference", async function () {
      const game = await openGame.call(this);
      const host = makeUser(game.hostId, "host");
      const watch = makeUser(null, "recipient");
      const other = makeUser(null, "other spectator");
      await game.userJoin(host);
      await game.userJoin(watch, { spectate: true });
      await game.userJoin(other, { spectate: true });
      await startBare(game);
      game.finished = true;
      game.currentState = -2;
      game.addStateToHistories("Postgame");
      game.openPostgameMeeting();
      game.isWhispers = () => true;
      const [recipient] = game.spectators;
      game.postgame.speak({
        sender: playerFor(game, host), content: "private postgame whisper",
        abilityName: "Whisper", abilityTarget: recipient.id,
      });
      expect(chatTexts(watch.socket)).to.include("private postgame whisper");
      expect(chatTexts(other.socket)).not.to.include("private postgame whisper");

      const refreshed = makeUser(watch.id, "recipient");
      await game.userJoin(refreshed, { spectate: true });
      const postgame = events(refreshed.socket, "meeting").find(({ data }) => data.id === game.postgame.id);
      const original = postgame?.data.messages.find(({ content }) => content === "private postgame whisper");
      expect(original).to.exist;
      const reference = {
        messageId: original.id, fromMeetingId: game.postgame.id,
        fromState: -2, toMeetingId: game.postgame.id,
      };
      refreshed.socket.sendToServer("reply", {
        quote: reference,
        message: { content: "postgame response", meetingId: game.postgame.id },
      });
      expect(events(refreshed.socket, "quote")).to.have.lengthOf(0);
      expect(chatTexts(refreshed.socket).some((text) => text.includes("private to a different audience"))).to.equal(true);
      expect(chatTexts(other.socket)).not.to.include("postgame response");
      expect(chatTexts(other.socket)).not.to.include("private postgame whisper");
    });

    it("keeps dead and spectator communication in its audience, and shares postgame", async function () {
      const Meeting = require("../../Games/core/Meeting");
      const VillageCore = require("../../Games/types/Mafia/roles/cards/VillageCore");
      const game = await openGame.call(this, { mafia: true });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      const watch = makeUser(null, "watch");
      await game.userJoin(host);
      await game.userJoin(other);
      await game.userJoin(watch, { spectate: true });
      await startBare(game);
      const live = playerFor(game, host);
      const dead = playerFor(game, other);
      const watcher = game.spectators[0];
      const room = game.createMeeting(Meeting, "Village");
      room.speech = true;
      room.join(live);
      dead.alive = false;
      room.join(dead, new VillageCore({}).meetings.Village);
      for (const user of [host, other, watch]) user.socket.flushMessages();

      room.speak({ sender: live, content: "public original" });
      const original = room.messages[0];
      const payload = {
        messageId: original.id, fromMeetingId: room.id, fromState: game.currentState,
        toMeetingId: room.id, messageContent: "not the original",
      };
      room.speak({ sender: dead, content: "dead chat" });
      dead.socket.sendToServer("reply", { quote: payload, message: { content: "dead reply", meetingId: room.id } });
      say(watcher, "/diceroll 1", room.id);
      watcher.socket.sendToServer("reply", {
        quote: { ...payload, toMeetingId: game.spectatorMeeting.id },
        message: { content: "spectator reply", meetingId: game.spectatorMeeting.id },
      });
      expect(heard(host.socket)).to.deep.equal(["public original"]);
      expect(heard(other.socket)).to.deep.equal(["public original", "dead chat", `quote:${original.id}`, "dead reply"]);
      const spectatorChat = heard(watch.socket);
      expect(spectatorChat.filter((text) => text.startsWith("watch rolled"))).to.have.lengthOf(1);
      expect(spectatorChat.filter((text) => !text.startsWith("watch rolled")))
        .to.deep.equal(["public original", `quote:${original.id}`, "spectator reply"]);
      expect(room.messages.find((message) => message.isQuote).messageContent).to.equal("public original");
      expect(room.getPlayerMessages("spectator").map((message) => message.content)).to.deep.equal(["public original"]);

      game.isTalkingDead = () => true;
      room.speak({ sender: dead, content: "allowed by the meeting mechanic" });
      expect(chatTexts(host.socket)).to.include("allowed by the meeting mechanic");
      expect(chatTexts(watch.socket)).not.to.include("allowed by the meeting mechanic");

      game.finished = true;
      game.currentState = -2;
      game.addStateToHistories("Postgame");
      game.openPostgameMeeting();
      game.postgame.speak({ sender: dead, content: "dead in postgame" });
      game.postgame.speak({ sender: watcher, content: "spectator in postgame" });
      game.postgame.speak({ sender: live, content: "living in postgame" });
      for (const user of [host, other, watch])
        expect(chatTexts(user.socket)).to.include.members([
          "dead in postgame", "spectator in postgame", "living in postgame",
        ]);

      for (const user of [host, other, watch]) user.socket.flushMessages();
      dead.socket.sendToServer("typing", { meetingId: game.postgame.id, isTyping: true });
      dead.socket.sendToServer("typing", { meetingId: game.postgame.id, isTyping: false });
      for (const user of [host, other, watch]) {
        expect(events(user.socket, "typing").map(({ data }) => data)).to.deep.equal([
          { playerId: dead.id, meetingId: game.postgame.id },
          { playerId: dead.id, meetingId: null },
        ]);
      }
    });
  });

  describe("?spectate=true from a seat", function () {
    it("cancels a running ready check like /spectate", async function () {
      const game = await openGame.call(this, { total: 2 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      await game.userJoin(host);
      await game.userJoin(other);
      game.startReadyCheck();
      game.isReadyCheckActive.should.equal(true);

      host.socket.flushMessages();
      const again = makeUser(other.id, "other");
      await game.userJoin(again, { spectate: true });

      game.players.should.have.lengthOf(1);
      game.spectators.should.have.lengthOf(1);
      game.spectators[0].user.id.should.equal(other.id);
      game.isReadyCheckActive.should.equal(false);
      should.not.exist(game.timers["pregameCountdown"]);
      events(host.socket, "readyCheck cancel").should.have.lengthOf(1);
      chatTexts(host.socket).should.include("other is now spectating.");
    });

    it("keeps the host seated when the other player leaves during the view lookup", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      await game.userJoin(host);
      await game.userJoin(other);

      // The preflight checks the existing user. Hold only the new
      // connection's view lookup, after that preflight has passed.
      const again = makeUser(game.hostId, "host");
      let release;
      const pending = new Promise((resolve) => { release = resolve; });
      const lookup = new Promise((resolve) => {
        game.canSpectateOmnisciently = async (user) => {
          if (user !== again) return false;
          resolve();
          return pending;
        };
      });
      const joining = game.userJoin(again, { spectate: true });
      await lookup;
      await game.playerLeave(playerFor(game, other));
      release(false);
      await joining;

      game.players.should.have.lengthOf(1);
      game.spectators.should.have.lengthOf(0);
      playerFor(game, host).socket.should.equal(again.socket);
      events(again.socket, "loaded").should.have.lengthOf(1);
      events(again.socket, "spectateFailed")[0].data.should.include("only player");
    });

    it("refuses the only seated player, who keeps the seat on the new connection", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      await game.userJoin(host);

      const again = makeUser(game.hostId, "host");
      await game.userJoin(again, { spectate: true });

      game.players.should.have.lengthOf(1);
      game.spectators.should.have.lengthOf(0);
      (await redis.inGame(host.id)).should.equal(game.id);
      playerFor(game, host).socket.should.equal(again.socket);
      events(again.socket, "loaded").should.have.lengthOf(1);
      events(again.socket, "spectateFailed")
        .map((e) => e.data)
        .should.deep.equal([
          "You are the only player in this game, so you cannot move to spectators. Leave the game instead, or wait for another player to join.",
        ]);
      events(again.socket, "error").should.have.lengthOf(0);
    });
  });

  describe("spectate socket event", function () {
    function spectateEvent(person) {
      person.socket.sendToServer("spectate");
    }

    it("moves a pregame player to spectators and hands off host", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      await game.userJoin(host);
      await game.userJoin(other);

      other.socket.flushMessages();
      spectateEvent(playerFor(game, host));
      await settle();

      game.players.should.have.lengthOf(1);
      game.spectators.should.have.lengthOf(1);
      game.spectators[0].user.id.should.equal(host.id);
      game.hostId.should.equal(other.id);
      expect(await redis.inGame(host.id)).to.equal(false);
      events(host.socket, "spectateFailed").should.have.lengthOf(0);
      chatTexts(other.socket).should.include("host is now spectating.");
    });

    it("cancels a running ready check", async function () {
      const game = await openGame.call(this, { total: 2 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      await game.userJoin(host);
      await game.userJoin(other);
      game.startReadyCheck();

      host.socket.flushMessages();
      spectateEvent(playerFor(game, other));
      await settle();

      game.isReadyCheckActive.should.equal(false);
      events(host.socket, "readyCheck cancel").should.have.lengthOf(1);
      game.spectators.should.have.lengthOf(1);
    });

    it("replies spectateFailed for the only seated player", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      await game.userJoin(host);

      host.socket.flushMessages();
      spectateEvent(playerFor(game, host));
      await settle();

      game.players.should.have.lengthOf(1);
      game.spectators.should.have.lengthOf(0);
      events(host.socket, "spectateFailed")
        .map((e) => e.data)
        .should.deep.equal([
          "You are the only player in this game, so you cannot move to spectators. Leave the game instead, or wait for another player to join.",
        ]);
      // The app gets the event, not a chat line.
      chatTexts(host.socket).some((t) => t.includes("only player")).should.equal(false);
    });

    it("replies spectateFailed when spectating is off", async function () {
      const game = await openGame.call(this, { total: 3, spectating: false });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      await game.userJoin(host);
      await game.userJoin(other);

      host.socket.flushMessages();
      spectateEvent(playerFor(game, host));
      await settle();

      game.players.should.have.lengthOf(2);
      events(host.socket, "spectateFailed")
        .map((e) => e.data)
        .should.deep.equal(["Spectating is not enabled for this game."]);
    });

    it("replies spectateFailed once the game has started", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      await game.userJoin(host);
      await game.userJoin(other);
      await startBare(game);

      host.socket.flushMessages();
      spectateEvent(playerFor(game, host));
      await settle();

      game.players.should.have.lengthOf(2);
      game.spectators.should.have.lengthOf(0);
      events(host.socket, "spectateFailed")
        .map((e) => e.data)
        .should.deep.equal(["You can only move to spectators during pregame."]);
    });

    it("replies spectateFailed to someone already spectating", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(watcher, { spectate: true });

      watcher.socket.flushMessages();
      spectateEvent(game.spectators[0]);
      await settle();

      game.spectators.should.have.lengthOf(1);
      events(watcher.socket, "spectateFailed")
        .map((e) => e.data)
        .should.deep.equal(["You are already spectating this game."]);
    });
  });

  describe("unknown commands", function () {
    const unknown = (name) =>
      `:system: Unknown command /${name}. Type /help for the list of commands.`;

    it("tells a player the command is unknown, and only them", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const other = makeUser(null, "other");
      await game.userJoin(host);
      await game.userJoin(other);

      host.socket.flushMessages();
      other.socket.flushMessages();
      say(playerFor(game, host), "/frobnicate now", game.pregame.id);
      await settle();

      chatTexts(host.socket).should.deep.equal([unknown("frobnicate")]);
      chatTexts(other.socket).should.deep.equal([]);
    });

    it("tells a spectator the command is unknown", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const watcher = makeUser(null, "watcher");
      await game.userJoin(host);
      await game.userJoin(watcher, { spectate: true });

      watcher.socket.flushMessages();
      host.socket.flushMessages();
      say(game.spectators[0], "/nope", game.pregame.id);
      await settle();

      chatTexts(watcher.socket).should.deep.equal([unknown("nope")]);
      chatTexts(host.socket).should.deep.equal([]);
    });

    it("answers a bare slash", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      await game.userJoin(host);

      host.socket.flushMessages();
      say(playerFor(game, host), "/", game.pregame.id);
      await settle();

      chatTexts(host.socket).should.deep.equal([
        ":system: Unknown command. Type /help for the list of commands.",
      ]);
    });

    it("does not flag known shared commands", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      await game.userJoin(host);

      host.socket.flushMessages();
      say(playerFor(game, host), "/help", game.pregame.id);
      say(playerFor(game, host), "/join", game.pregame.id);
      await settle();

      const texts = chatTexts(host.socket);
      texts.length.should.be.above(0);
      texts.some((t) => t.includes("Unknown command")).should.equal(false);
    });

    it("leaves game-type commands to the game type", function () {
      const MafiaPlayer = require("../../Games/types/Mafia/Player");
      MafiaPlayer.prototype.gameCommands().should.include("extend");
      const LiarsDicePlayer = require("../../Games/types/LiarsDice/Player");
      LiarsDicePlayer.prototype.gameCommands().should.include("hack");

      // A game-type command gets the parsed command back from the shared
      // parser, with no unknown reply.
      const Player = require("../../Games/core/Player");
      const alerts = [];
      const fake = {
        game: { type: "Mafia" },
        sendAlert: (text) => alerts.push(text),
        gameCommands: () => ["extend"],
      };
      const cmd = Player.prototype.parseCommand.call(fake, {
        content: "/extend",
      });
      cmd.name.should.equal("extend");
      alerts.should.deep.equal([]);

      fake.gameCommands = () => [];
      expect(
        Player.prototype.parseCommand.call(fake, { content: "/extend" })
      ).to.equal(undefined);
      alerts.should.deep.equal([unknown("extend")]);
    });
  });

  describe("watching flag", function () {
    it("is a boolean on every entry: true now, false for past spectators", async function () {
      const game = await openGame.call(this, { total: 3 });
      const host = makeUser(game.hostId, "host");
      const a = makeUser(null, "a");
      const b = makeUser(null, "b");
      await game.userJoin(host);
      await game.userJoin(a, { spectate: true });
      await game.userJoin(b, { spectate: true });

      say(game.spectators.filter((s) => s.user.id === a.id)[0], "/join", game.pregame.id);
      await settle();

      const byName = {};
      for (const info of Object.values(game.getAllSpectatorInfo()))
        byName[info.name] = info.watching;
      byName.should.deep.equal({ a: false, b: true });

      // What a pregame player is sent carries the same explicit values.
      host.socket.flushMessages();
      game.broadcastSpectators();
      const sent = events(host.socket, "spectators");
      const last = sent[sent.length - 1].data;
      Object.values(last)
        .map((s) => typeof s.watching)
        .should.deep.equal(["boolean", "boolean"]);
    });
  });
});
