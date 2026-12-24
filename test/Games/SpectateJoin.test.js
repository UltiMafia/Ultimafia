const dotenv = require("dotenv").config();
const chai = require("chai"),
  should = chai.should(),
  expect = chai.expect;
const db = require("../../db/db");
const redis = require("../../modules/redis");
const shortid = require("shortid");
const Game = require("../../Games/core/Game");
const { games } = require("../../Games/games");
const User = require("../../Games/core/User");
const Socket = require("../../lib/sockets").TestSocket;
const models = require("../../db/models");

let seq = 0;
const createdUserIds = [];
const createdRoundIds = [];

function nextId(prefix) {
  seq += 1;
  return `${prefix}${seq}`;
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

async function makeGame(extra) {
  extra = extra || {};
  const game = new Game({
    id: extra.id || nextId("g"),
    hostId: extra.hostId || nextId("h"),
    settings: {
      setup: { id: "setup", total: extra.total || 3 },
      private: true,
      ranked: !!extra.ranked,
      competitive: !!extra.competitive,
      competitiveRound: extra.competitiveRound,
      spectating: extra.spectating !== false,
      readyCheck: extra.readyCheck !== false,
      stateLengths: { Day: 1000, Night: 1000 },
    },
    isTest: true,
  });
  await game.init();
  // isTest would start immediately when the seats fill, skipping the ready check.
  game.checkGameStart = () => {};
  return game;
}

async function seedUser(user) {
  createdUserIds.push(user.id);
  return models.User.create({
    id: user.id,
    name: user.name,
    deleted: false,
    goldHearts: 0,
    stats: {},
  });
}

describe("Games/SpectateJoin", function () {
  this.timeout(20000);

  before(async function () {
    await db.promise;
  });

  after(async function () {
    await models.User.deleteMany({ id: { $in: createdUserIds } });
    await models.Ban.deleteMany({ userId: { $in: createdUserIds } });
    await models.LeavePenalty.deleteMany({ userId: { $in: createdUserIds } });
    await models.CompetitiveRound.deleteMany({ _id: { $in: createdRoundIds } });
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

  it("ignores a permission read that finishes after postgame cleared the ban", async function () {
    const game = await openGame.call(this, { competitive: true });
    const user = makeUser(null, "lateRead");
    await seedUser(user);
    await game.userJoin(user);
    const find = models.Ban.find;
    let resume;
    const paused = new Promise(resolve => { resume = resolve; });
    let captured;
    const ready = new Promise(resolve => { captured = resolve; });
    models.Ban.find = function (...args) {
      const query = find.apply(this, args);
      return { async select(fields) {
        const result = await query.select(fields);
        captured();
        await paused;
        return result;
      } };
    };
    const pending = redis.cacheUserPermissions(user.id);
    try {
      await ready;
      await redis.setGameState(game.id, "Postgame");
    } finally {
      models.Ban.find = find;
      resume();
    }
    expect((await pending).perms.publicChat).not.to.be.ok;
    expect((await redis.getUserPermissions(user.id)).perms.publicChat).to.equal(true);
  });

  it("blocks a retained spectator from taking a second seat or removing ranked restrictions", async function () {
    const watching = await openGame.call(this);
    const user = makeUser(null, "twoTabs");
    await seedUser(user);
    await watching.userJoin(user, { spectate: true });
    const playing = await makeGame({ ranked: true });
    try {
      await playing.userJoin(makeUser(user.id, user.name));
      await redis.setGameStatus(playing.id, "In Progress");
      await redis.setGameState(playing.id, "Day");
      await watching.takeSeat(watching.findSpectator(user));
      expect(events(user.socket, "takeSeatFailed")[0].data).to.match(/leave your current game/);
      expect(watching.findSpectator(user)).to.exist;
      expect(watching.findJoinedPlayer(user)).to.equal(null);
      expect(await redis.inGame(user.id)).to.equal(playing.id);
      expect((await redis.getUserPermissions(user.id)).perms.publicChat).not.to.be.ok;
    } finally {
      playing.clearTimers();
      await playing.cancel();
    }
  });

  for (const viaSpectator of [false, true]) {
    it(`transfers postgame membership only on a successful ${viaSpectator ? "takeSeat" : "player join"}`, async function () {
      const next = await openGame.call(this, { ranked: true });
      const old = await makeGame({ ranked: true });
      games[old.id] = old;
      try {
        const user = makeUser(null, "returning");
        await seedUser(user);
        await models.Ban.create({
          id: shortid.generate(), userId: user.id, permissions: ["editPost"], expires: 0, type: "manual",
        });
        await old.userJoin(makeUser(old.hostId, "other"));
        await old.userJoin(user);
        const player = old.findJoinedPlayer(user);
        old.started = old.finished = true;
        old.currentState = -2;
        old.addStateToHistories("Postgame");
        old.openPostgameMeeting();
        await redis.setGameState(old.id, "Postgame");
        const { perms } = await redis.getUserPermissions(user.id);
        expect(perms.publicChat).to.equal(true);
        expect(perms.postReply).to.equal(true);
        expect(perms.editPost).not.to.be.ok;
        expect(await redis.inGame(user.id)).to.equal(old.id);
        const arriving = makeUser(user.id, user.name);
        if (viaSpectator) {
          await next.userJoin(arriving, { spectate: true });
          expect(old.postgame.members[player.id]).to.exist;
          await next.takeSeat(next.findSpectator(arriving));
        } else {
          await next.userJoin(arriving);
        }
        expect(next.findJoinedPlayer(arriving)).to.exist;
        expect(await redis.inGame(user.id)).to.equal(next.id);
        expect(old.postgame.members[player.id]).not.to.exist;
        expect(player.left).to.equal(true);
        expect(events(user.socket, "left")).to.have.lengthOf(1);
        await redis.leaveGame(user.id, old.id);
        expect((await redis.getUserPermissions(user.id)).perms.publicChat).not.to.be.ok;
      } finally {
        old.clearTimers();
        await old.cancel();
      }
    });
  }

  it("keeps postgame when the destination is full and cannot accept spectators", async function () {
    const next = await openGame.call(this, { total: 1, spectating: false });
    await next.userJoin(makeUser(next.hostId, "host"));
    const old = await makeGame();
    try {
      await redis.setGameState(old.id, "Postgame");
      const user = makeUser(old.hostId, "returning");
      await next.userJoin(user);
      expect(events(user.socket, "error")[0].data).to.match(/Spectating is not enabled/);
      expect(await redis.inGame(user.id)).to.equal(old.id);
      expect((await redis.getGameInfo(old.id, true)).players).to.include(user.id);
    } finally {
      old.clearTimers();
      await old.cancel();
    }
  });

  it("restores postgame if a spectator disconnects during the seat write", async function () {
    const next = await openGame.call(this, { ranked: true });
    const old = await makeGame();
    const user = makeUser(old.hostId, "watcher");
    const join = redis.joinGame;
    try {
      await seedUser(user);
      await redis.setGameState(old.id, "Postgame");
      await next.userJoin(user, { spectate: true });
      const watcher = next.findSpectator(user);
      redis.joinGame = async (...args) => {
        const result = await join(...args);
        next.removeSpectator(watcher);
        return result;
      };
      await next.takeSeat(watcher);
      expect(next.findJoinedPlayer(user)).to.equal(null);
      expect(await redis.inGame(user.id)).to.equal(old.id);
      expect((await redis.getGameInfo(old.id, true)).players).to.include(user.id);
      expect((await redis.getUserPermissions(user.id)).perms.publicChat).to.equal(true);
    } finally {
      redis.joinGame = join;
      old.clearTimers();
      await old.cancel();
    }
  });

  it("does not leave an empty lobby when hosting loses a seat race", async function () {
    const playing = await openGame.call(this);
    const id = nextId("losingHost");
    let error;
    try {
      await makeGame({ id, hostId: playing.hostId });
    } catch (e) {
      error = e;
    }
    expect(error?.message).to.match(/leave your current game/);
    expect(await redis.gameExists(id)).to.equal(false);
    expect(await redis.inGame(playing.hostId)).to.equal(playing.id);
  });

  it("allows spectating from postgame without releasing the old seat", async function () {
    const game = await openGame.call(this);
    const old = await makeGame();
    try {
      const user = makeUser(old.hostId, "watcher");
      await redis.setGameState(old.id, "Postgame");
      await game.userJoin(user, { spectate: true });
      expect(game.spectators).to.have.lengthOf(1);
      expect(events(user.socket, "loaded")).to.have.lengthOf(1);
      expect(await redis.inGame(user.id)).to.equal(old.id);
      expect(game.players).to.have.lengthOf(0);
    } finally {
      old.clearTimers();
      await old.cancel();
    }
  });

  it("still refuses spectating from an unfinished game", async function () {
    const game = await openGame.call(this);
    const old = await makeGame();
    try {
      const user = makeUser(old.hostId, "watcher");
      await game.userJoin(user, { spectate: true });
      expect(game.spectators).to.have.lengthOf(0);
      expect(events(user.socket, "error")[0].data).to.match(/leave your current game/);
      expect(await redis.inGame(user.id)).to.equal(old.id);
    } finally {
      old.clearTimers();
      await old.cancel();
    }
  });

  it("spectate intent does not take a seat and can speak in pregame", async function () {
    const game = await openGame.call(this, { total: 3 });
    const player = makeUser(game.hostId, "host");
    const spectatorUser = makeUser(null, "spec");

    await game.userJoin(player);
    await game.userJoin(spectatorUser, { spectate: true });

    game.players.should.have.lengthOf(1);
    game.spectators.should.have.lengthOf(1);
    game.alivePlayers().should.have.lengthOf(1);

    const spectator = game.spectators[0];
    spectator.user.id.should.equal(spectatorUser.id);
    should.exist(game.pregame.members[spectator.id]);
    game.pregame.members[spectator.id].canTalk.should.equal(true);
    expect(await redis.inGame(spectatorUser.id)).to.equal(false);
    (await redis.inGame(player.id)).should.equal(game.id);

    player.socket.flushMessages();
    spectatorUser.socket.flushMessages();
    spectator.socket.sendToServer("speak", {
      content: "hello from spec",
      meetingId: String(game.pregame.id),
      abilityName: "",
      abilityTarget: "",
    });

    const heardByPlayer = events(player.socket, "message");
    const heardBySpec = events(spectatorUser.socket, "message");
    heardByPlayer.should.have.lengthOf(1);
    heardByPlayer[0].data.content.should.equal("hello from spec");
    heardBySpec.should.have.lengthOf(1);
    heardBySpec[0].data.content.should.equal("hello from spec");
  });

  it("sends each typing action once to players and spectators", async function () {
    const Meeting = require("../../Games/core/Meeting");
    const game = await openGame.call(this, { total: 3 });
    const host = makeUser(game.hostId, "host");
    const watcher = makeUser(null, "spec");

    await game.userJoin(host);
    await game.userJoin(makeUser(null, "other"));
    await game.userJoin(watcher, { spectate: true });

    const player = game.players.array()[0];
    host.socket.flushMessages();
    watcher.socket.flushMessages();

    game.pregame.typing(player.id, true);

    const started = events(host.socket, "typing");
    const startedSpec = events(watcher.socket, "typing");
    started.should.have.lengthOf(1);
    startedSpec.should.have.lengthOf(1);
    started[0].data.should.deep.equal({
      playerId: player.id,
      meetingId: game.pregame.id,
    });
    startedSpec[0].data.should.deep.equal(started[0].data);

    host.socket.flushMessages();
    watcher.socket.flushMessages();
    game.pregame.typing(player.id, false);

    events(host.socket, "typing").should.deep.equal([
      { eventName: "typing", data: { playerId: player.id, meetingId: null } },
    ]);
    events(watcher.socket, "typing").should.deep.equal([
      { eventName: "typing", data: { playerId: player.id, meetingId: null } },
    ]);

    // In-game spectators are not Village members. They still get the one
    // town-visible typing event from the spectator broadcast.
    host.socket.flushMessages();
    watcher.socket.flushMessages();
    const village = new Meeting(game, "Village");
    village.speech = true;
    for (const participant of game.players) village.join(participant);
    village.typing(player.id, true);

    events(host.socket, "typing").should.have.lengthOf(1);
    events(watcher.socket, "typing").should.deep.equal([
      {
        eventName: "typing",
        data: { playerId: player.id, meetingId: village.id },
      },
    ]);
  });

  it("does not treat spectate string false as spectate intent", async function () {
    const game = await openGame.call(this);
    const user = makeUser(game.hostId, "host");

    await game.userJoin(user, { spectate: "false" });

    game.players.should.have.lengthOf(1);
    game.spectators.should.have.lengthOf(0);
    (await redis.inGame(user.id)).should.equal(game.id);
  });

  it("refuses the next spectator when the limit is full", async function () {
    const game = await openGame.call(this);
    game.spectatorLimit = 1;
    const first = makeUser(null, "first");
    const second = makeUser(null, "second");

    await game.userJoin(first, { spectate: true });
    await game.userJoin(second, { spectate: true });

    game.spectators.should.have.lengthOf(1);
    game.players.should.have.lengthOf(0);
    events(second.socket, "error")
      .map((message) => message.data)
      .should.include("Spectator limit reached");
    expect(await redis.inGame(second.id)).to.equal(false);
  });

  it("refuses spectating when the lobby has it turned off", async function () {
    const game = await openGame.call(this, { spectating: false });
    const user = makeUser(null, "watcher");

    await game.userJoin(user, { spectate: true });

    game.spectators.should.have.lengthOf(0);
    game.players.should.have.lengthOf(0);
    events(user.socket, "error")
      .map((message) => message.data)
      .should.include("Spectating is not enabled for this game");
  });

  it("keeps a seated player seated when spectating is off", async function () {
    const game = await openGame.call(this, { spectating: false });
    const seated = makeUser(game.hostId, "host");
    await game.userJoin(seated);

    const again = makeUser(game.hostId, "host");
    await game.userJoin(again, { spectate: true });

    game.players.should.have.lengthOf(1);
    game.spectators.should.have.lengthOf(0);
    (await redis.inGame(game.hostId)).should.equal(game.id);
    events(again.socket, "spectateFailed")
      .map((message) => message.data)
      .should.include("Spectating is not enabled for this game.");
    events(again.socket, "error").should.have.lengthOf(0);
  });

  it("clears the host redis seat when the host joins as a spectator", async function () {
    const game = await openGame.call(this);
    (await redis.inGame(game.hostId)).should.equal(game.id);

    const host = makeUser(game.hostId, "host");
    await game.userJoin(host, { spectate: true });

    game.players.should.have.lengthOf(0);
    game.spectators.should.have.lengthOf(1);
    expect(await redis.inGame(game.hostId)).to.equal(false);
  });

  it("seats one player when userJoin calls race", async function () {
    const game = await openGame.call(this, { total: 3 });
    const specUser = makeUser(null, "spec");

    await Promise.all([game.userJoin(specUser), game.userJoin(specUser)]);

    const seated = game.players
      .array()
      .filter((p) => (p.userId || p.user.id) === specUser.id);
    seated.should.have.lengthOf(1);
    const spectating = game.spectators.filter(
      (sp) => sp.user && sp.user.id === specUser.id
    );
    spectating.should.have.lengthOf(0);
  });

  it("keeps the connection open when two spectate joins race on it", async function () {
    const game = await openGame.call(this, { total: 3 });
    const specUser = makeUser(null, "spec");
    // TestSocket has no terminate(); record it per instance so a handoff that
    // hangs up the socket it is meant to keep is visible here.
    specUser.socket.terminate = function () {
      this.terminated = true;
    };

    await Promise.all([
      game.userJoin(specUser, { spectate: true }),
      game.userJoin(specUser, { spectate: true }),
    ]);

    const spectating = game.spectators.filter(
      (sp) => sp.user && sp.user.id === specUser.id
    );
    spectating.should.have.lengthOf(1);
    expect(specUser.socket.terminated).to.equal(undefined);
    Object.keys(specUser.socket.listeners).length.should.be.above(0);
  });

  it("adds one spectator when two spectate joins race", async function () {
    const game = await openGame.call(this, { total: 3 });
    const specUser = makeUser(null, "spec");

    // Two tabs opening ?spectate=true at the same moment.
    await Promise.all([
      game.userJoin(specUser, { spectate: true }),
      game.userJoin(specUser, { spectate: true }),
    ]);

    const spectating = game.spectators.filter(
      (sp) => sp.user && sp.user.id === specUser.id
    );
    spectating.should.have.lengthOf(1);
    game.players.should.have.lengthOf(0);
  });

  it("seats one player when takeSeat packets race", async function () {
    const game = await openGame.call(this, { total: 3 });
    const specUser = makeUser(null, "spec");
    await game.userJoin(specUser, { spectate: true });
    const spectator = game.spectators[0];

    // Holding the toggle down sends these faster than the awaits resolve.
    await Promise.all([
      game.takeSeat(spectator),
      game.takeSeat(spectator),
      game.takeSeat(spectator),
    ]);

    const seated = game.players
      .array()
      .filter((p) => (p.userId || p.user.id) === specUser.id);
    seated.should.have.lengthOf(1);
    game.players.should.have.lengthOf(1);
    game.spectators.should.have.lengthOf(0);
  });

  it("takeSeat uses the normal join path", async function () {
    const game = await openGame.call(this, { total: 2 });
    const spectatorUser = makeUser(null, "spec");
    await game.userJoin(spectatorUser, { spectate: true });
    const spectator = game.spectators[0];
    let markDone;
    const seated = new Promise((resolve) => {
      markDone = resolve;
    });
    const originalTakeSeat = game.takeSeat.bind(game);
    game.takeSeat = function (person) {
      return Promise.resolve(originalTakeSeat(person)).then(
        (result) => {
          markDone();
          return result;
        },
        (error) => {
          markDone();
          throw error;
        }
      );
    };

    spectator.socket.sendToServer("takeSeat");
    await seated;

    game.players.should.have.lengthOf(1);
    game.spectators.should.have.lengthOf(0);
    expect(game.pregameSpectatorUserIds.has(spectatorUser.id)).to.equal(false);
    (await redis.inGame(spectatorUser.id)).should.equal(game.id);
    should.exist(game.pregame.members[game.players.array()[0].id]);

    const spectatorFlags = events(spectatorUser.socket, "isSpectator");
    expect(spectatorFlags[spectatorFlags.length - 1].data).to.equal(false);
  });

  it("takeSeat refuses a banned spectator and leaves them spectating", async function () {
    const game = await openGame.call(this);
    const user = makeUser(null, "banned");
    await game.userJoin(user, { spectate: true });
    game.banned[user.id] = true;

    await game.takeSeat(game.spectators[0]);

    game.players.should.have.lengthOf(0);
    game.spectators.should.have.lengthOf(1);
    expect(await redis.inGame(user.id)).to.equal(false);
    events(user.socket, "takeSeatFailed")
      .map((message) => message.data)
      .should.include("You are banned from this game.");
  });

  it("takeSeat refuses ranked and competitive players without permission", async function () {
    const ranked = await openGame.call(this, { ranked: true, total: 2 });
    const rankedUser = makeUser(null, "ranked");
    await seedUser(rankedUser);
    await models.Ban.create({
      id: shortid.generate(),
      userId: rankedUser.id,
      modId: null,
      expires: 0,
      permissions: ["playRanked"],
      type: "site",
      auto: false,
    });
    await gameJoinSpectate(ranked, rankedUser);

    await ranked.takeSeat(ranked.spectators[0]);

    ranked.players.should.have.lengthOf(0);
    ranked.spectators.should.have.lengthOf(1);
    events(rankedUser.socket, "takeSeatFailed")
      .map((message) => message.data)
      .should.include(
        "You are unable to play ranked games. Please contact an admin if this is in error."
      );

    ranked.clearTimers();
    await ranked.cancel();
    this.currentGame = null;

    const round = await models.CompetitiveRound.create({
      season: Date.now(),
      number: 1,
      startDate: new Date().toISOString().slice(0, 10),
      currentDay: 1,
      remainingReviewDays: 4,
    });
    createdRoundIds.push(round._id);
    const competitive = await openGame.call(this, {
      competitive: true,
      competitiveRound: { season: round.season, number: round.number },
      total: 2,
    });
    const compUser = makeUser(null, "comp");
    await seedUser(compUser);
    await models.Ban.create({
      id: shortid.generate(),
      userId: compUser.id,
      modId: null,
      expires: 0,
      permissions: ["playCompetitive"],
      type: "site",
      auto: false,
    });
    await gameJoinSpectate(competitive, compUser);

    await competitive.takeSeat(competitive.spectators[0]);

    competitive.players.should.have.lengthOf(0);
    events(compUser.socket, "takeSeatFailed")
      .map((message) => message.data)
      .should.include(
        "You are unable to play competitive games. Please contact an admin if this is in error."
      );
  });

  it("lets a spectator take a ranked seat with no hearts", async function () {
    const ranked = await openGame.call(this, { ranked: true, total: 2 });
    const user = makeUser(null, "rankedPlayer");
    await seedUser(user);
    await gameJoinSpectate(ranked, user);

    await ranked.takeSeat(ranked.spectators[0]);

    ranked.players.should.have.lengthOf(1);
    ranked.players.at(0).user.id.should.equal(user.id);
    events(user.socket, "takeSeatFailed").should.have.lengthOf(0);

    ranked.clearTimers();
    await ranked.cancel();
    this.currentGame = null;
  });

  it("takeSeat refuses a leave penalty and a full lobby", async function () {
    const penalizedGame = await openGame.call(this, { total: 2 });
    const penalized = makeUser(null, "penalized");
    await seedUser(penalized);
    await models.LeavePenalty.create({
      userId: penalized.id,
      canPlayAfter: Date.now() + 10 * 60000,
      level: 1,
    });
    await gameJoinSpectate(penalizedGame, penalized);

    await penalizedGame.takeSeat(penalizedGame.spectators[0]);

    penalizedGame.players.should.have.lengthOf(0);
    events(penalized.socket, "takeSeatFailed")[0].data.should.match(
      /unable to play games/
    );

    penalizedGame.clearTimers();
    await penalizedGame.cancel();
    this.currentGame = null;

    const full = await openGame.call(this, { total: 1 });
    const host = makeUser(full.hostId, "host");
    const watcher = makeUser(null, "watcher");
    await full.userJoin(host);
    await full.userJoin(watcher, { spectate: true });

    await full.takeSeat(full.spectators[0]);

    full.players.should.have.lengthOf(1);
    full.spectators.should.have.lengthOf(1);
    events(watcher.socket, "takeSeatFailed")
      .map((message) => message.data)
      .should.include("No open seats.");
    expect(await redis.inGame(watcher.id)).to.equal(false);
  });

  for (const blocked of [false, true]) {
    it(`handles ${blocked ? "a blocked" : "an eligible"} account taking a matching guest's seat during a full ready check`, async function () {
      const game = await openGame.call(this, { total: 2 });
      const host = makeUser(game.hostId, "host");
      const guest = makeUser(null, "guest");
      const watcher = makeUser(null, "watcher");
      guest.guest = true;
      guest.ip = watcher.ip = "192.0.2.1";
      if (blocked) {
        await seedUser(watcher);
        await models.LeavePenalty.create({ userId: watcher.id, canPlayAfter: Date.now() + 600000, level: 1 });
      }
      await game.userJoin(host);
      await game.userJoin(guest);
      await game.userJoin(watcher, { spectate: true });
      const spectator = game.findSpectator(watcher);
      game.isReadyCheckActive = true;

      await game.takeSeat(spectator);

      expect(game.players.length).to.equal(2);
      if (blocked) {
        expect(game.findSpectator(watcher)).to.equal(spectator);
        expect(game.findJoinedPlayer(guest)).to.exist;
        expect(game.isReadyCheckActive).to.equal(true);
        expect(events(watcher.socket, "takeSeatFailed")[0].data).to.match(/leaving game/);
      } else {
        expect(game.findSpectator(watcher)).to.equal(null);
        expect(game.findJoinedPlayer(watcher)).to.exist;
        expect(game.findSpectator(guest)).to.exist;
        expect(game.isReadyCheckActive).to.equal(false);
      }
    });
  }

  it("serializes a seated account reconnect with a guest spectator taking a seat", async function () {
    const game = await openGame.call(this, { total: 3 });
    const host = makeUser(game.hostId, "host");
    host.ip = "192.0.2.1";
    const guest = makeUser(null, "guest");
    guest.guest = true;
    guest.ip = "192.0.2.2";
    await game.userJoin(host);
    await game.userJoin(guest, { spectate: true });
    const reconnect = makeUser(host.id, host.name);
    reconnect.ip = guest.ip;

    let entered, release, reconnectEntered;
    const atWrite = new Promise((resolve) => { entered = resolve; });
    const writeBarrier = new Promise((resolve) => { release = resolve; });
    const atReconnect = new Promise((resolve) => { reconnectEntered = resolve; });
    const joinGame = redis.joinGame;
    const findJoined = game.findJoinedPlayer;
    game.findJoinedPlayer = function (user, ...args) {
      if (user === reconnect) reconnectEntered();
      return findJoined.call(this, user, ...args);
    };
    redis.joinGame = async (id, ...args) => {
      if (id === guest.id) {
        entered();
        await writeBarrier;
      }
      return joinGame(id, ...args);
    };
    try {
      const taking = game.takeSeat(game.findSpectator(guest));
      await atWrite;
      const reconnecting = game.userJoin(reconnect);
      await atReconnect;
      // Flush continuations without unlocking the suspended Redis write.
      await new Promise(setImmediate);
      release();
      await Promise.all([taking, reconnecting]);
      expect(game.findJoinedPlayer(host).connectionIp).to.equal(guest.ip);
      expect(game.findJoinedPlayer(guest)).to.equal(null);
      expect(game.findSpectator(guest)).to.exist;
    } finally {
      release();
      redis.joinGame = joinGame;
    }
  });

  it("moves unready players to spectators without charging hearts", async function () {
    async function run(ranked) {
      const game = await openGame.call(this, { ranked: ranked, total: 2 });
      const readyUser = makeUser(game.hostId, "ready");
      const lateUser = makeUser(null, "late");
      await seedUser(readyUser);
      await seedUser(lateUser);
      await game.userJoin(readyUser);
      await game.userJoin(lateUser);

      const beforeReady = await models.User.findOne({
        id: readyUser.id,
      }).lean();
      const beforeLate = await models.User.findOne({ id: lateUser.id }).lean();

      game.startReadyCheck();
      const readyPlayer = game.players.array().filter((player) => {
        return player.user.id === readyUser.id;
      })[0];
      game.playerReady(readyPlayer);

      readyUser.socket.flushMessages();
      lateUser.socket.flushMessages();
      await game.failReadyCheck();

      game.players.should.have.lengthOf(1);
      game.players.array()[0].user.id.should.equal(readyUser.id);
      game.spectators.should.have.lengthOf(1);
      game.spectators[0].user.id.should.equal(lateUser.id);
      should.exist(game.pregame.members[game.spectators[0].id]);
      expect(await redis.inGame(lateUser.id)).to.equal(false);
      (await redis.inGame(readyUser.id)).should.equal(game.id);

      events(lateUser.socket, "readyCheck failed").should.have.lengthOf(1);
      events(lateUser.socket, "readyCheck cancel").should.have.lengthOf(0);
      events(readyUser.socket, "readyCheck cancel").should.have.lengthOf(1);
      events(readyUser.socket, "readyCheck failed").should.have.lengthOf(0);

      const afterReady = await models.User.findOne({ id: readyUser.id }).lean();
      const afterLate = await models.User.findOne({ id: lateUser.id }).lean();
      afterReady.goldHearts.should.equal(beforeReady.goldHearts);
      afterLate.goldHearts.should.equal(beforeLate.goldHearts);
      const penalties = await models.LeavePenalty.find({
        userId: { $in: [readyUser.id, lateUser.id] },
      });
      penalties.should.have.lengthOf(0);

      game.clearTimers();
      await game.cancel();
      this.currentGame = null;
    }

    await run.call(this, false);
    await run.call(this, true);
  });

  it("remembers a pregame spectator across refresh", async function () {
    const game = await openGame.call(this, { total: 2 });
    // No reconnect grace: the closed socket removes the spectator right away,
    // so the return goes through the remembered user id.
    game.spectatorReconnectGraceMs = 0;
    const user = makeUser(null, "refresh");
    await game.userJoin(user, { spectate: true });

    game.spectators[0].socket.sendToServer("disconnected");

    game.spectators.should.have.lengthOf(0);
    expect(game.pregameSpectatorUserIds.has(user.id)).to.equal(true);

    const returned = makeUser(user.id, "refresh");
    await game.userJoin(returned);

    game.players.should.have.lengthOf(0);
    game.spectators.should.have.lengthOf(1);
    expect(await redis.inGame(user.id)).to.equal(false);
  });

  it("does not count spectators toward start or veg", async function () {
    const game = await openGame.call(this, { total: 2, spectating: true });
    const seen = [];
    game.checkGameStart = function () {
      seen.push(this.players.length);
    };

    const player = makeUser(game.hostId, "host");
    const spectatorUser = makeUser(null, "spec");
    await game.userJoin(player);
    await game.userJoin(spectatorUser, { spectate: true });

    seen.should.eql([1]);
    game.players.should.have.lengthOf(1);
    game.alivePlayers().should.have.lengthOf(1);
    expect(game.started).to.not.equal(true);

    const spectator = game.spectators[0];
    // An empty veg vote is immediately ready and would advance the state.
    game.gotoNextState = () => {};
    game.checkVeg();
    should.not.exist(game.vegKickMeeting.members[spectator.id]);
    should.exist(game.vegKickMeeting.members[game.players.array()[0].id]);
    game.clearTimer("vegKickCountdown");

    game.assignRoles = () => {};
    game.captureStartingFactions = () => {};
    game.gotoNextState = () => {};
    // start() only runs on a full table; the spectator does not fill it.
    game.setup.total = game.players.length;
    await game.start();

    game.players.should.have.lengthOf(1);
    game.alivePlayers().should.have.lengthOf(1);
    should.not.exist(game.pregame.members[spectator.id]);

    game.makeMeetings();
    should.exist(game.spectatorMeeting.members[spectator.id]);
    should.not.exist(game.pregame.members[spectator.id]);
  });
});

async function gameJoinSpectate(game, user) {
  await game.userJoin(user, { spectate: true });
}
