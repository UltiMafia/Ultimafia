const dotenv = require("dotenv").config();
const chai = require("chai"),
  should = chai.should(),
  expect = chai.expect;
const db = require("../../db/db");
const redis = require("../../modules/redis");
const shortid = require("shortid");
const Game = require("../../Games/types/Mafia/Game");
const MafiaWinners = require("../../Games/types/Mafia/Winners");
const User = require("../../Games/core/User");
const Socket = require("../../lib/sockets").TestSocket;
const models = require("../../db/models");
const { Types } = require("mongoose");

function makeUser() {
  return new User({
    id: shortid.generate(),
    socket: new Socket(),
    name: shortid.generate(),
    settings: {},
    isTest: true,
  });
}

function makeUsers(amt) {
  const users = [];
  for (let i = 0; i < amt; i++) users.push(makeUser());
  return users;
}

// checkGameStart() fires start() without awaiting, so ranked/competitive
// games (which do async stock snapshots inside start() before assignRoles)
// may not have reached the "started" state by the time the last userJoin
// resolves. Poll until roles are assigned on every player.
async function waitForRolesAssigned(game) {
  while (!game.finished) {
    let ready = game.started && game.players.length > 0;
    if (ready) {
      for (const p of game.players) {
        if (!p.role) {
          ready = false;
          break;
        }
      }
    }
    if (ready) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function makeGame(
  setup,
  { ranked = false, competitive = false, stateLength = 0, preJoinHook } = {}
) {
  const users = makeUsers(setup.total);
  const game = new Game({
    id: shortid.generate(),
    hostId: users[0].id,
    settings: {
      setup,
      ranked,
      competitive,
      stateLengths: { Day: stateLength, Night: stateLength },
      pregameCountdownLength: 0,
    },
    isTest: true,
  });

  await game.init();
  // Allow the caller to attach socket listeners before the game starts so
  // that onClientEvent doesn't have to replay any past "meeting" events
  // (which, combined with sync vote→meeting broadcasts, can spiral into a
  // runaway chain through the test socket).
  if (preJoinHook) await preJoinHook({ game, users });
  for (const user of users) await game.userJoin(user);
  await waitForRolesAssigned(game);
  return { game, users };
}

function getRoles(game) {
  const roles = {};
  for (const player of game.players) {
    const roleName = player.role.name;
    if (!roles[roleName]) roles[roleName] = player;
    else if (Array.isArray(roles[roleName])) roles[roleName].push(player);
    else {
      roles[roleName] = [roles[roleName], player];
    }
  }
  return roles;
}

function addListenerToPlayers(players, eventName, action) {
  for (const player of players) {
    player.user.socket.onClientEvent(eventName, action);
  }
}

function waitForGameEnd(game) {
  return new Promise((resolve, reject) => {
    const interval = setInterval(() => {
      try {
        if (game.finished) {
          clearInterval(interval);
          resolve();
        }
      } catch (e) {
        reject(e);
      }
    }, 20);
  });
}

// Village condemns the Mafioso → Village wins deterministically.
// Returns a preJoinHook that attaches a "meeting" listener to every user's
// socket BEFORE the game starts, so socket.onClientEvent has no past
// messages to replay.
//
// Vote once per meeting. A vote that does not change the state makes the
// player broadcast the meeting again synchronously, so voting from inside
// that broadcast would recurse until the stack overflows. Real sockets are
// asynchronous; TestSocket's listener is not. Safehouse and BotcConversion
// guard their auto-voters the same way.
function autoVillageWin() {
  const voted = new Set();
  return ({ game, users }) => {
    // We can't resolve the Mafioso player.id until roles are assigned, so
    // we close over `game` and look it up lazily inside the handler.
    for (const user of users) {
      user.socket.onClientEvent("meeting", function (meeting) {
        if (!meeting.voting || game.finished) return;
        const voteKey = `${user.id}:${meeting.id}`;
        if (voted.has(voteKey)) return;
        voted.add(voteKey);

        if (meeting.name === "Village") {
          let mafioso = null;
          for (const p of game.players) {
            if (p.role && p.role.name === "Mafioso") {
              mafioso = p;
              break;
            }
          }
          this.sendToServer("vote", {
            selection: mafioso ? mafioso.id : "*",
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", { selection: "*", meetingId: meeting.id });
        }
      });
    }
  };
}

// Attach a setup.id to the in-memory setup only when the test also seeds a
// matching Setup mongo doc. Attaching an id without seeding causes
// adjustSkillRatings / recordSetupStats to fail and spiral into error
// handlers that try to post to Discord, eventually OOMing.
function mafiaSetup({ id, total = 3 } = {}) {
  const setup = {
    total,
    roles: [{ Villager: total - 1, Mafioso: 1 }],
  };
  if (id) setup.id = id;
  return setup;
}

async function seedUserDoc(user, { goldHearts = 0 } = {}) {
  return models.User.create({
    id: user.id,
    name: user.name,
    goldHearts,
    stats: {},
  });
}

async function getUserDoc(user) {
  return models.User.findOne({ id: user.id }).lean();
}

async function seedSetupAndVersion(setupConfig, { ranked, competitive } = {}) {
  const setupDoc = await models.Setup.create({
    id: setupConfig.id,
    hash: shortid.generate(),
    name: "StatsTestSetup",
    gameType: "Mafia",
    total: setupConfig.total,
    roles: JSON.stringify(setupConfig.roles),
    ranked: !!ranked,
    competitive: !!competitive,
    version: 0,
    played: 0,
  });
  const setupVersion = await models.SetupVersion.create({
    version: 0,
    setup: setupDoc._id,
    changelog: "stats-test",
    played: 0,
  });
  return { setupDoc, setupVersion };
}

describe("Stats recording", function () {
  // A few of these tests do several Mongo round-trips; the default 2s
  // timeout is not always enough on a loaded CI runner.
  this.timeout(10000);

  before(async function () {
    await db.promise;
  });

  beforeEach(async function () {
    await redis.client.flushdbAsync();
  });

  afterEach(async function () {
    await models.User.deleteMany({ name: /^.+$/ }).exec();
    await models.Setup.deleteMany({ name: "StatsTestSetup" }).exec();
    await models.SetupVersion.deleteMany({ changelog: "stats-test" }).exec();
  });

  describe("Player stats — completed games", function () {
    it("counts an anonymous guest at result time without counting again on persistence", async function () {
      const setup = mafiaSetup({ id: `stats-${shortid.generate()}` });
      await seedSetupAndVersion(setup);
      let guestId;
      const { game } = await makeGame(setup, {
        stateLength: 60000,
        async preJoinHook({ game, users }) {
          game.anonymousGame = true;
          game.anonymousDeck = [{
            name: "Stats test deck",
            profiles: users.map((_, index) => ({
              _id: new Types.ObjectId(),
              name: `Anonymous ${index}`,
            })),
          }];
          const guest = users[0];
          guest.guest = true;
          guestId = guest.id;
          for (const user of users) await seedUserDoc(user);
          await models.User.updateOne({ id: guestId }, { guest: true, guestGamesPlayed: 19 });
        },
      });
      game.isTest = false;
      const guest = game.findJoinedPlayer({ id: guestId });
      expect(guest.user.id).to.equal(undefined);
      expect(guest.originalProfile.userId).to.equal(guestId);
      let beforeReveal;
      game.events.once("aboutToFinish", () => {
        beforeReveal = models.User.findOne({ id: guestId }).lean().exec();
      });
      try {
        const winners = new MafiaWinners(game);
        winners.addGroup("No one");
        await game.endGame(winners);
        expect((await beforeReveal).guestGamesPlayed).to.equal(20);
        expect(guest.user.id).to.equal(guestId);
        await game.endPostgame();
        const saved = await models.User.findOne({ id: guestId }).lean();
        expect(saved.games).to.have.lengthOf(1);
        expect(saved.guestGamesPlayed).to.equal(20);
      } finally {
        game.clearTimers();
        await models.Game.deleteOne({ id: game.id });
      }
    });

    it("persists stat deltas without overwriting newer game results", async function () {
      const user = makeUser();
      await seedUserDoc(user);

      const firstSnapshot = new User({
        id: user.id,
        socket: new Socket(),
        name: user.name,
        settings: {},
        stats: {},
      });
      const secondSnapshot = new User({
        id: user.id,
        socket: new Socket(),
        name: user.name,
        settings: {},
        stats: {},
      });

      firstSnapshot.stats.Mafia = {
        all: {
          totalGames: 1,
          wins: { count: 0, total: 1 },
        },
      };
      secondSnapshot.stats.Mafia = {
        all: {
          totalGames: 1,
          wins: { count: 1, total: 1 },
        },
      };

      await models.User.updateOne(
        { id: user.id },
        {
          $inc: Game.buildNumericIncrements(
            firstSnapshot.initialStats,
            firstSnapshot.stats,
            "stats"
          ),
        }
      ).exec();
      await models.User.updateOne(
        { id: user.id },
        {
          $inc: Game.buildNumericIncrements(
            secondSnapshot.initialStats,
            secondSnapshot.stats,
            "stats"
          ),
        }
      ).exec();

      const doc = await getUserDoc(user);
      doc.stats.Mafia.all.totalGames.should.equal(2);
      doc.stats.Mafia.all.wins.total.should.equal(2);
      doc.stats.Mafia.all.wins.count.should.equal(1);
    });

    it("recordStat tolerates incomplete legacy buckets without crashing", async function () {
      // The incomplete bucket must exist before the game ends: recordStat
      // fills it in at endPostgame. Installing it after makeGame returns is
      // too late, because the auto-vote has already finished the game.
      const { game } = await makeGame(mafiaSetup(), {
        preJoinHook: (ctx) => {
          autoVillageWin()(ctx);
          for (const user of ctx.users) {
            user.stats.Mafia = {
              all: {
                totalGames: 0,
                wins: { count: 0, total: 0 },
                abandons: { count: 0, total: 0 },
              },
              unranked: { totalGames: 1 },
            };
          }
        },
      });

      await waitForGameEnd(game);
      game.finished.should.equal(true);

      for (const player of game.players) {
        const unranked = player.user.stats.Mafia.unranked;
        unranked.wins.total.should.be.at.least(1);
        unranked.wins.count.should.be.at.least(0);
      }
    });

    it("unranked game: records Mafia.unranked only", async function () {
      const { game } = await makeGame(mafiaSetup(), {
        preJoinHook: autoVillageWin(),
      });
      const roles = getRoles(game);
      await waitForGameEnd(game);

      for (const player of game.players) {
        const mafia = player.user.stats["Mafia"];

        mafia.unranked.totalGames.should.equal(1);
        mafia.unranked.wins.total.should.equal(1);
        mafia.unranked.abandons.total.should.equal(0);
        mafia.unranked.abandons.count.should.equal(0);

        mafia.all.totalGames.should.equal(0);
        mafia.all.wins.total.should.equal(0);
        mafia.all.wins.count.should.equal(0);
        mafia.all.abandons.total.should.equal(0);
      }

      roles["Mafioso"].user.stats["Mafia"].unranked.wins.count.should.equal(0);
      for (const v of [].concat(roles["Villager"])) {
        v.user.stats["Mafia"].unranked.wins.count.should.equal(1);
      }
    });

    it("ranked game: records Mafia.all only", async function () {
      const { game } = await makeGame(mafiaSetup(), {
        ranked: true,
        preJoinHook: autoVillageWin(),
      });
      const roles = getRoles(game);
      await waitForGameEnd(game);

      for (const player of game.players) {
        const mafia = player.user.stats["Mafia"];

        mafia.all.totalGames.should.equal(1);
        mafia.all.wins.total.should.equal(1);
        mafia.all.abandons.total.should.equal(0);

        mafia.unranked.totalGames.should.equal(0);
        mafia.unranked.wins.total.should.equal(0);
        mafia.unranked.wins.count.should.equal(0);
        mafia.unranked.abandons.total.should.equal(0);
      }

      roles["Mafioso"].user.stats["Mafia"].all.wins.count.should.equal(0);
      for (const v of [].concat(roles["Villager"])) {
        v.user.stats["Mafia"].all.wins.count.should.equal(1);
      }
    });

    it("competitive game: records Mafia.all only", async function () {
      const { game } = await makeGame(mafiaSetup(), {
        competitive: true,
        preJoinHook: autoVillageWin(),
      });
      const roles = getRoles(game);
      await waitForGameEnd(game);

      for (const player of game.players) {
        const mafia = player.user.stats["Mafia"];

        mafia.all.totalGames.should.equal(1);
        mafia.all.wins.total.should.equal(1);
        mafia.all.abandons.total.should.equal(0);

        mafia.unranked.totalGames.should.equal(0);
        mafia.unranked.wins.total.should.equal(0);
        mafia.unranked.wins.count.should.equal(0);
        mafia.unranked.abandons.total.should.equal(0);
      }

      roles["Mafioso"].user.stats["Mafia"].all.wins.count.should.equal(0);
      for (const v of [].concat(roles["Villager"])) {
        v.user.stats["Mafia"].all.wins.count.should.equal(1);
      }
    });
  });

  describe("Player stats — abandoned (vegged) games", function () {
    // Long stateLengths so the game stalls in Day 1 while we manually veg a
    // player and process the kill action deterministically.
    async function stallAndVeg(gameOpts = {}) {
      const { game } = await makeGame(mafiaSetup(), {
        ...gameOpts,
        stateLength: 60000,
      });

      const vegger = game.players.at(0);
      await game.vegPlayer(vegger);
      // vegPlayer queues a priority -999 kill action; run it now so the
      // kill fires and sets hadVegKill synchronously.
      game.processActionQueue();

      return { game, vegger };
    }

    it("unranked vegged: hadVegKill, abandon recorded in unranked only", async function () {
      const { game, vegger } = await stallAndVeg();

      game.hadVegKill.should.equal(true);
      game.ranked.should.equal(false);
      game.competitive.should.equal(false);

      vegger.user.stats["Mafia"].unranked.totalGames.should.equal(1);
      vegger.user.stats["Mafia"].unranked.abandons.total.should.equal(1);
      vegger.user.stats["Mafia"].unranked.abandons.count.should.equal(1);

      // "all" bucket never touched for an unranked game
      vegger.user.stats["Mafia"].all.totalGames.should.equal(0);
      vegger.user.stats["Mafia"].all.abandons.total.should.equal(0);
      vegger.user.stats["Mafia"].all.abandons.count.should.equal(0);

      // endPostgame gate: Mafia + hadVegKill → stats never persisted
      (game.type === "Mafia" && game.hadVegKill).should.equal(true);
    });

    it("ranked vegged: ranked flipped off; totalGames stayed in all", async function () {
      const { game, vegger } = await stallAndVeg({ ranked: true });

      game.hadVegKill.should.equal(true);
      game.ranked.should.equal(false);

      // totalGames was recorded at game start, while ranked was still true
      vegger.user.stats["Mafia"].all.totalGames.should.equal(1);
      vegger.user.stats["Mafia"].unranked.totalGames.should.equal(0);

      // abandons are recorded by Mafia.recordLeaveStats BEFORE super.vegPlayer
      // flips ranked via makeUnranked(), so the abandon lands in `all`.
      vegger.user.stats["Mafia"].all.abandons.total.should.equal(1);
      vegger.user.stats["Mafia"].all.abandons.count.should.equal(1);
      vegger.user.stats["Mafia"].unranked.abandons.total.should.equal(0);

      (game.type === "Mafia" && game.hadVegKill).should.equal(true);
    });

    it("competitive vegged: competitive flipped off; totalGames stayed in all", async function () {
      const { game, vegger } = await stallAndVeg({ competitive: true });

      game.hadVegKill.should.equal(true);
      game.competitive.should.equal(false);

      vegger.user.stats["Mafia"].all.totalGames.should.equal(1);
      vegger.user.stats["Mafia"].unranked.totalGames.should.equal(0);

      vegger.user.stats["Mafia"].all.abandons.total.should.equal(1);
      vegger.user.stats["Mafia"].all.abandons.count.should.equal(1);
      vegger.user.stats["Mafia"].unranked.abandons.total.should.equal(0);

      (game.type === "Mafia" && game.hadVegKill).should.equal(true);
    });
  });

  describe("Abandoned games — heart refund and DB non-inflation", function () {
    // These tests seed real User docs so we can observe goldHearts
    // changes from Game.start() charging and vegPlayer → refundHeartsForIntegrityBreak.

    async function makeRankedishGameSeeded(gameOpts) {
      const setup = mafiaSetup({ total: gameOpts.setupTotal });
      const users = makeUsers(setup.total);
      const game = new Game({
        id: shortid.generate(),
        hostId: users[0].id,
        settings: {
          setup,
          ...gameOpts,
          stateLengths: { Day: 60000, Night: 60000 },
          pregameCountdownLength: 0,
        },
        isTest: true,
      });
      await game.init();

      // Seed User docs BEFORE userJoin so start()'s heart charge actually
      // finds rows to $inc.
      for (const u of users) {
        await seedUserDoc(u, { goldHearts: 3 });
      }

      for (const u of users) await game.userJoin(u);
      await waitForRolesAssigned(game);
      return { game, users };
    }

    it("ranked vegged: no charge, refund or stats inflation", async function () {
      const { game } = await makeRankedishGameSeeded({ ranked: true });

      game.started.should.equal(true);
      game.heartsChargedAtStart.should.equal(false);

      const vegger = game.players.at(0);
      await game.vegPlayer(vegger);
      game.processActionQueue();
      await game.endIntegrityBreakBatch();

      game.hadVegKill.should.equal(true);
      game.ranked.should.equal(false);
      game.heartsRefundedOnIntegrityBreak.should.equal(false);

      // totalGames is NOT inflated in the DB — endPostgame is gated on
      // skipStatsSave, which is true for any Mafia game with hadVegKill.
      // (endPostgame never runs in isTest mode anyway; assert the gate.)
      (game.type === "Mafia" && game.hadVegKill).should.equal(true);
      for (const player of game.players) {
        const doc = await getUserDoc(player.user);
        doc.goldHearts.should.equal(3);
        expect(doc.stats?.Mafia).to.equal(undefined);
      }
    });

    it("competitive vegged: non-veggers get goldHearts refunded, vegger does not", async function () {
      const { game, users } = await makeRankedishGameSeeded({
        competitive: true,
      });

      game.started.should.equal(true);
      game.heartsChargedAtStart.should.equal(true);

      for (const u of users) {
        const doc = await getUserDoc(u);
        doc.goldHearts.should.equal(2);
      }

      const vegger = game.players.at(0);
      await game.vegPlayer(vegger);
      game.processActionQueue();
      await game.endIntegrityBreakBatch();

      game.hadVegKill.should.equal(true);
      game.competitive.should.equal(false);
      game.heartsRefundedOnIntegrityBreak.should.equal(true);

      for (const player of game.players) {
        const doc = await getUserDoc(player.user);
        if (player.id === vegger.id) {
          doc.goldHearts.should.equal(2);
        } else {
          doc.goldHearts.should.equal(3);
        }
      }

      for (const player of game.players) {
        const doc = await getUserDoc(player.user);
        expect(doc.stats?.Mafia).to.equal(undefined);
      }
    });

    it("several players veg in one phase: none of them is refunded", async function () {
      const { game, users } = await makeRankedishGameSeeded({ competitive: true });

      // One player is already out: they were charged at start, died and left,
      // and took no part in the break.
      const departed = game.players.at(2);
      departed.kill("nightkill");
      await game.playerLeave(departed);

      // The reported game: the day vote times out and every alive player vegs
      // in the same phase, so responsibility is not one player's.
      const [first, second] = game.players;
      // Meeting.finish holds the batch while it vegs every non-voter in one
      // loop; this mirrors that instead of calling the actions independently.
      game.beginIntegrityBreakBatch();
      game.vegPlayer(first);
      game.vegPlayer(second);
      await game.endIntegrityBreakBatch();

      const firstDoc = await getUserDoc(first.user);
      const secondDoc = await getUserDoc(second.user);
      const departedDoc = await getUserDoc(users[2]);

      // Both veggers keep paying, and the one who died and left before the
      // break is made whole.
      firstDoc.goldHearts.should.equal(2);
      secondDoc.goldHearts.should.equal(2);
      departedDoc.goldHearts.should.equal(3);
    });

    it("a second leave in the same phase is refunded, the first is not", async function () {
      // Five players so the game is still running after both leaves: a game
      // that has already ended never reaches the leave branch again.
      const { game, users } = await makeRankedishGameSeeded({
        competitive: true,
        setupTotal: 5,
      });

      const first = game.players.at(0);
      const second = game.players.at(1);
      const stayed = game.players.at(2);

      await game.playerLeave(first);
      // A separate action, not part of the batch that broke the game: this
      // player is declining to play out a game that is already unranked.
      await new Promise((resolve) => setTimeout(resolve, 10));
      await game.playerLeave(second);
      await game.endIntegrityBreakBatch();

      // The later leaver is not responsible for the break at all, which is what
      // stops a much later refund from excluding them.
      Array.from(game.integrityBreakUserIds).should.not.include(second.user.id);

      const firstDoc = await getUserDoc(first.user);
      const secondDoc = await getUserDoc(second.user);
      const stayedDoc = await getUserDoc(stayed.user);

      firstDoc.goldHearts.should.equal(2);
      secondDoc.goldHearts.should.equal(3);
      stayedDoc.goldHearts.should.equal(3);
    });

    it("unranked vegged: no charge and no refund", async function () {
      const { game, users } = await makeRankedishGameSeeded({});

      game.started.should.equal(true);
      game.heartsChargedAtStart.should.equal(false);

      const vegger = game.players.at(0);
      await game.vegPlayer(vegger);
      game.processActionQueue();

      game.hadVegKill.should.equal(true);

      // hearts untouched for everyone
      for (const u of users) {
        const doc = await getUserDoc(u);
        doc.goldHearts.should.equal(3);
      }
    });
  });

  describe("Setup stats — SetupVersion writes", function () {
    // recordSetupStats writes per-faction and per-role aggregates tagged
    // with "unranked" | "ranked" | "competitive" (alignmentAgg/roleAgg),
    // plus lengthAgg and played, and short-circuits on hadVegKill (only
    // incrementing totalVegs). endPostgame is skipped in isTest mode, so we
    // invoke recordSetupStats directly against a seeded Setup + SetupVersion.

    async function runCompletedAndRecord(gameOpts) {
      const setup = mafiaSetup({ id: `stats-${shortid.generate()}` });
      await seedSetupAndVersion(setup, gameOpts);
      const { game } = await makeGame(setup, {
        ...gameOpts,
        preJoinHook: autoVillageWin(),
      });
      await waitForGameEnd(game);
      const setupDoc = await models.Setup.findOne({ id: setup.id });
      await game.recordSetupStats(setupDoc);
      return { game, setup, setupDoc };
    }

    async function fetchSv(setupDoc) {
      return models.SetupVersion.findOne({ setup: setupDoc._id }).lean();
    }

    function expectAggregatesForTag(sv, tag) {
      // Village wins the auto-voted game; Mafia has no wins entry.
      const village = sv.setupStats.alignmentAgg.Village[tag];
      village.games.should.equal(1);
      village.wins.should.equal(1);

      const mafia = sv.setupStats.alignmentAgg.Mafia[tag];
      mafia.games.should.equal(1);
      expect(mafia.wins).to.equal(undefined);

      // Two Villagers and one Mafioso played this game.
      sv.setupStats.roleAgg.Villager[tag].games.should.equal(2);
      sv.setupStats.roleAgg.Mafioso[tag].games.should.equal(1);
      sv.setupStats.lengthAgg[tag].count.should.equal(1);
      sv.setupStats.lengthAgg[tag].sumMs.should.be.at.least(0);
    }

    it("unranked completed: aggregates tagged 'unranked'", async function () {
      const { setupDoc } = await runCompletedAndRecord({});
      const sv = await fetchSv(setupDoc);

      sv.played.should.equal(1);
      sv.setupStats.totalVegs.should.equal(0);
      expectAggregatesForTag(sv, "unranked");
    });

    it("ranked completed: aggregates tagged 'ranked'", async function () {
      const { setupDoc } = await runCompletedAndRecord({ ranked: true });
      const sv = await fetchSv(setupDoc);

      sv.played.should.equal(1);
      sv.setupStats.totalVegs.should.equal(0);
      expectAggregatesForTag(sv, "ranked");
    });

    it("competitive completed: aggregates tagged 'competitive'", async function () {
      const { setupDoc } = await runCompletedAndRecord({ competitive: true });
      const sv = await fetchSv(setupDoc);

      sv.played.should.equal(1);
      sv.setupStats.totalVegs.should.equal(0);
      expectAggregatesForTag(sv, "competitive");
    });

    it("conversion: villager converted to Mafia, Mafia wins → Village win rate is 0%", async function () {
      // 3 Villager + 1 Yakuza. Yakuza converts a Villager to Mafioso, then
      // Mafia wins (Yakuza + converted Villager). The pre-fix behaviour
      // bucketed every player by their starting role, so this game would
      // credit Village with a win in alignmentAgg — a "win" the Village
      // never actually earned. After the fix, final roles are used and
      // Village registers no win while Mafia registers one.
      const setupConfig = {
        id: `stats-${shortid.generate()}`,
        total: 4,
        roles: [{ Villager: 3, Yakuza: 1 }],
      };
      await seedSetupAndVersion(setupConfig);

      const { game } = await makeGame(setupConfig, { stateLength: 60000 });

      const yakuza = game.players.filter((p) => p.role.name === "Yakuza")[0];
      const villagers = game.players.filter((p) => p.role.name === "Villager");
      yakuza.should.exist;
      villagers.length.should.equal(3);

      // Yakuza converts the first villager to Mafioso (the actual Yakuza
      // mechanic also kills the Yakuza via seppuku — we don't need to
      // simulate the kill since dead players still count as winners).
      const convertedVillager = villagers[0];
      convertedVillager.setRole("Mafioso", null, true, true, true, "Mafia");
      convertedVillager.role.name.should.equal("Mafioso");
      convertedVillager.role.alignment.should.equal("Mafia");

      // Mafia wins: the Yakuza and the converted Mafioso. recordSetupStats
      // is normally called by endPostgame after this.winners is populated;
      // build the same shape directly.
      const winners = new MafiaWinners(game);
      winners.addPlayer(yakuza, "Mafia");
      winners.addPlayer(convertedVillager, "Mafia");
      winners.determinePlayers();
      game.winners = winners;

      const setupDoc = await models.Setup.findOne({ id: setupConfig.id });
      await game.recordSetupStats(setupDoc);

      const sv = await fetchSv(setupDoc);

      // Two Village starters remain Village at game end (the third one was
      // converted), so the Village faction is recorded as a played game with
      // no win; Mafia records the win.
      const villageAgg = sv.setupStats.alignmentAgg.Village.unranked;
      villageAgg.games.should.equal(1);
      expect(villageAgg.wins).to.equal(undefined);
      const mafiaAgg = sv.setupStats.alignmentAgg.Mafia.unranked;
      mafiaAgg.games.should.equal(1);
      mafiaAgg.wins.should.equal(1);

      // Aggregate maps reflect final roles too. Mongoose Map fields come
      // back as plain objects via .lean().
      const plays = sv.alignmentPlays || {};
      const wins = sv.alignmentWins || {};
      plays.Village.should.equal(2);
      plays.Mafia.should.equal(2);
      expect(wins.Village).to.equal(undefined);
      wins.Mafia.should.equal(2);
    });

    it("vegged game: totalVegs incremented; played/aggregates NOT touched", async function () {
      const setup = mafiaSetup({ id: `stats-${shortid.generate()}` });
      await seedSetupAndVersion(setup, { ranked: true });

      const { game } = await makeGame(setup, {
        ranked: true,
        stateLength: 60000,
      });

      const vegger = game.players.at(0);
      await game.vegPlayer(vegger);
      game.processActionQueue();
      game.hadVegKill.should.equal(true);

      const setupDoc = await models.Setup.findOne({ id: setup.id });
      await game.recordSetupStats(setupDoc);

      const sv = await fetchSv(setupDoc);
      sv.setupStats.totalVegs.should.equal(1);
      sv.played.should.equal(0);
      expect(sv.setupStats.alignmentAgg?.Village).to.equal(undefined);
      expect(sv.setupStats.roleAgg?.Villager).to.equal(undefined);
      expect(sv.setupStats.lengthAgg?.unranked).to.equal(undefined);
    });
  });
});
