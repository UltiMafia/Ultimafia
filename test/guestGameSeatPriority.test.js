const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { loadModule } = require("./helpers/vmModuleLoader");

const root = path.resolve(__dirname, "..");

const ArrayHash = loadModule("Games/core/ArrayHash.js", {});

function loadGame(overrides = {}) {
  const deps = Object.fromEntries(
    [...fs.readFileSync(path.join(root, "Games/core/Game.js"), "utf8")
      .matchAll(/require\("([^"\n]+)"\)/g)]
      .map((m) => [m[1], {}])
  );
  Object.assign(
    deps,
    {
      "../../modules/logging": () => ({ error() {}, warn() {}, info() {} }),
      "../../modules/redis": { async joinGame() {}, async leaveGame() {} },
      "../../modules/accountUnlink": { async getUnlinkedAccountIds() { return []; } },
      "./Player": function () { return { init() {}, send() {} }; },
      "../../modules/heartRefund": require("../modules/heartRefund"),
      "./botPlayers": { isTestBotPlayer: () => false },
      "../../data/constants": require("../data/constants"),
      "../../routes/utils": {
        async verifyPermission() {
          return true;
        },
      },
      "../../db/models": {
        User: {
          findOne() {
            return {
              select() {
                return {
                  async lean() {
                    return { guestGamesPlayed: 0 };
                  },
                };
              },
            };
          },
        },
        LeavePenalty: {
          findOne() {
            return { select: async () => null };
          },
        },
      },
    },
    overrides
  );
  return loadModule("Games/core/Game.js", deps);
}

function loadGameWithHistory(history, overrides = {}) {
  return loadGame({
    "../../db/models": {
      User: {
        find(filter) {
          const ids =
            filter && filter.id && Array.isArray(filter.id.$in)
              ? filter.id.$in
              : [];
          return {
            select() {
              return {
                async lean() {
                  return ids.map((id) => history[id]).filter(Boolean);
                },
              };
            },
          };
        },
        findOne() {
          return {
            select() {
              return {
                async lean() {
                  return { guestGamesPlayed: 0 };
                },
              };
            },
          };
        },
      },
      LeavePenalty: { findOne() { return { select: async () => null }; } },
    },
    ...overrides,
  });
}

function makeGame(Game, options = {}) {
  const game = Object.create(Game.prototype);
  // Production stores seats in an ArrayHash keyed by player id; use the real
  // container so missing Array methods fail here rather than only at runtime.
  const players = new ArrayHash();
  for (const player of options.players || []) players.push(player);
  Object.assign(game, {
    started: false,
    starting: false,
    currentState: -1,
    competitive: false,
    ranked: false,
    tutorial: null,
    tutorialSettings: null,
    spectators: [],
    players,
    banned: {},
    demoted: [],
  });
  game.isTutorial = () => !!(game.tutorial || game.tutorialSettings);
  game.demoteGuestToSpectator = async (player) => {
    game.demoted.push(player);
  };
  return game;
}

function player(overrides = {}) {
  return {
    id: overrides.id || "p",
    left: false,
    isBot: false,
    isGuestAccount: false,
    connectionIp: null,
    connectionFingerprint: null,
    ...overrides,
  };
}

describe("Guest seat priority", function () {
  const Game = loadGame();

  const DIGEST_A = "v1:" + "a".repeat(64);
  const DIGEST_B = "v1:" + "b".repeat(64);

  it("matches the restrict fingerprint digest and exact IPs only", function () {
    const fp = { platform: "web", stable: "s1", unstable: "u1" };
    // Same restrict digest matches even when canvas/user-agent changed the
    // stable/unstable hashes.
    expect(
      Game.prototype.connectionsShareEvidence(
        { connectionFingerprint: fp, connectionRestrictDigest: DIGEST_A },
        {
          connectionFingerprint: { platform: "web", stable: "s2", unstable: "u2" },
          connectionRestrictDigest: DIGEST_A,
        }
      )
    ).to.equal(true);
    // Same stable hash is no longer enough when the restrict digest differs.
    expect(
      Game.prototype.connectionsShareEvidence(
        { connectionFingerprint: fp, connectionRestrictDigest: DIGEST_B },
        { connectionFingerprint: fp, connectionRestrictDigest: DIGEST_A }
      )
    ).to.equal(false);
    expect(
      Game.prototype.connectionsShareEvidence(
        { connectionFingerprint: fp },
        { connectionFingerprint: fp }
      )
    ).to.equal(false);
    expect(
      Game.prototype.connectionsShareEvidence(
        { connectionIp: "1.2.3.4" },
        { connectionIp: "1.2.3.4" }
      )
    ).to.equal(true);
    expect(
      Game.prototype.connectionsShareEvidence(
        { connectionIp: "1.2.3.4", connectionFingerprint: fp, connectionRestrictDigest: DIGEST_A },
        { connectionIp: "5.6.7.8", connectionFingerprint: { platform: "web", stable: "s2" }, connectionRestrictDigest: DIGEST_B }
      )
    ).to.equal(false);
    expect(Game.prototype.connectionsShareEvidence({}, { connectionIp: "1.2.3.4" })).to.equal(false);
  });

  it("moves a guest off its seat when an account on the same IP joins", async function () {
    const guestSeat = player({ id: "g1", isGuestAccount: true, connectionIp: "1.2.3.4" });
    const accountSeat = player({ id: "p2", connectionIp: "9.9.9.9" });
    const game = makeGame(Game, { players: [guestSeat, accountSeat] });
    const joining = { id: "acct", guest: false, ip: "1.2.3.4", fingerprint: null };

    const result = await game.guestSeatPriority(joining, false);
    expect(result.allowed).to.equal(true);
    expect(game.demoted).to.deep.equal([guestSeat]);
  });

  it("moves a guest off its seat when an account on the same device joins", async function () {
    const fp = { platform: "web", stable: "s1", unstable: "u1" };
    const guestSeat = player({
      id: "g1",
      isGuestAccount: true,
      connectionIp: "1.2.3.4",
      connectionFingerprint: fp,
      connectionRestrictDigest: DIGEST_A,
    });
    const game = makeGame(Game, { players: [guestSeat] });
    const joining = {
      id: "acct",
      guest: false,
      ip: "8.8.8.8",
      fingerprint: { ...fp, stable: "s-other-canvas", unstable: "u2" },
      restrictDigest: DIGEST_A,
    };
    const result = await game.guestSeatPriority(joining, false);
    expect(result.allowed).to.equal(true);
    expect(game.demoted).to.deep.equal([guestSeat]);
  });

  it("does not displace a guest when the joining account cannot take a seat", async function () {
    const guestSeat = player({
      id: "g1",
      isGuestAccount: true,
      connectionIp: "1.2.3.4",
      connectionFingerprint: { platform: "web", stable: "s1", unstable: "u1" },
      connectionRestrictDigest: DIGEST_A,
    });
    const game = makeGame(Game, { players: [guestSeat] });
    game.seatBlockReason = async () =>
      "You are unable to play games for another 10 minutes due to leaving game(s).";
    const joining = {
      id: "acct",
      guest: false,
      ip: "8.8.8.8",
      fingerprint: { platform: "web", stable: "s2", unstable: "u2" },
      restrictDigest: DIGEST_A,
    };
    const result = await game.guestSeatPriority(joining, false);
    expect(result.allowed).to.equal(false);
    expect(result.cannotTakeSeat).to.equal(true);
    expect(game.demoted).to.deep.equal([]);
  });

  function seatableGame(game) {
    game.setup = { total: 1 };
    game._tutorialClosing = false;
    game.playersGone = {};
    game.spectatorHintUserIds = { delete() {} };
    game.joinMutexLock = async () => {};
    game.joinMutexUnlock = () => {};
    game.demoteGuestToSpectator = async (guest) => {
      game.demoted.push(guest);
      delete game.players[guest.id];
    };
    game.pregame = { join() {} };
    game.sendPlayerJoin = () => {};
    game.sendAllGameInfo = () => {};
    game.checkGameStart = () => {};
    game.Player = function () {
      return { id: "new", init() {}, send() {} };
    };
    return game;
  }

  it("frees the guest seat in a full lobby before checking capacity", async function () {
    const guestSeat = player({
      id: "g1",
      isGuestAccount: true,
      connectionIp: "1.2.3.4",
    });
    const game = seatableGame(
      makeGame(Game, { players: [guestSeat] })
    );
    const joining = { id: "acct", guest: false, ip: "1.2.3.4", fingerprint: null };
    const outcome = {};
    const seated = await Game.prototype.seatPlayer.call(game, joining, false, outcome);
    expect(seated).to.not.equal(null);
    expect(outcome.refusal).to.equal(undefined);
    expect(game.demoted).to.deep.equal([guestSeat]);
    expect(game.players.length).to.equal(1);
  });

  it("does not displace a full lobby guest for an account that cannot take the seat", async function () {
    const guestSeat = player({
      id: "g1",
      isGuestAccount: true,
      connectionIp: "1.2.3.4",
    });
    const game = seatableGame(
      makeGame(Game, { players: [guestSeat] })
    );
    game.seatBlockReason = async () => "You are unable to play games for another 10 minutes due to leaving game(s).";
    const joining = { id: "acct", guest: false, ip: "1.2.3.4", fingerprint: null };
    const outcome = {};
    const seated = await Game.prototype.seatPlayer.call(game, joining, false, outcome);
    expect(seated).to.equal(null);
    expect(outcome.refusal).to.match(/leaving game/);
    expect(game.demoted).to.deep.equal([]);
    expect(game.players.length).to.equal(1);
  });

  it("never demotes real accounts sharing an IP with a joining account", async function () {
    const other = player({ id: "p1", connectionIp: "1.2.3.4" });
    const game = makeGame(Game, { players: [other] });
    const joining = { id: "acct", guest: false, ip: "1.2.3.4", fingerprint: null };
    const result = await game.guestSeatPriority(joining, false);
    expect(result.allowed).to.equal(true);
    expect(game.demoted).to.deep.equal([]);
  });

  it("detects a matching seated player through the ArrayHash player container", async function () {
    const guestSeat = player({
      id: "g1",
      isGuestAccount: true,
      connectionIp: "1.2.3.4",
      connectionFingerprint: { platform: "web", stable: "s1", unstable: "u1" },
      connectionRestrictDigest: DIGEST_A,
    });
    const game = makeGame(Game, { players: [guestSeat] });
    expect(await game.hasConflictingSeat({ guest: true, ip: "1.2.3.4", fingerprint: null })).to.equal(true);
    expect(
      await game.hasConflictingSeat({
        guest: true,
        ip: "5.6.7.8",
        fingerprint: { platform: "web", stable: "s2", unstable: "u2" },
        restrictDigest: DIGEST_A,
      })
    ).to.equal(true);
    expect(
      await game.hasConflictingSeat({
        guest: true,
        ip: "5.6.7.8",
        fingerprint: { platform: "web", stable: "s1", unstable: "u1" },
        restrictDigest: DIGEST_B,
      })
    ).to.equal(false);
  });

  it("does not seat a guest beside a matching account or guest", async function () {
    const accountSeat = player({ id: "p1", connectionIp: "1.2.3.4" });
    const game = makeGame(Game, { players: [accountSeat] });
    const guestJoining = { id: "g2", guest: true, ip: "1.2.3.4", fingerprint: null };
    const refused = await game.guestSeatPriority(guestJoining, false);
    expect(refused.allowed).to.equal(false);
    expect(refused.reason).to.match(/same network or device/);

    const guestSeat = player({
      id: "g1",
      isGuestAccount: true,
      connectionFingerprint: { platform: "web", stable: "s1" },
      connectionRestrictDigest: DIGEST_A,
    });
    const game2 = makeGame(Game, { players: [guestSeat] });
    const secondGuest = {
      id: "g2",
      guest: true,
      ip: "5.5.5.5",
      fingerprint: { platform: "web", stable: "s2", unstable: "x" },
      restrictDigest: DIGEST_A,
    };
    const refused2 = await game2.guestSeatPriority(secondGuest, false);
    expect(refused2.allowed).to.equal(false);
    expect(game2.demoted).to.deep.equal([]);
  });

  it("allows an unrelated guest and ignores everything after start or for bots", async function () {
    const accountSeat = player({ id: "p1", connectionIp: "1.2.3.4" });
    const game = makeGame(Game, { players: [accountSeat] });
    const guest = { id: "g2", guest: true, ip: "7.7.7.7", fingerprint: null };
    expect((await game.guestSeatPriority(guest, false)).allowed).to.equal(true);

    game.started = true;
    expect((await game.guestSeatPriority(guest, false)).allowed).to.equal(true);
    game.started = false;
    expect((await game.guestSeatPriority(guest, true)).allowed).to.equal(true);
  });

  it("refuses guests when only previously recorded IP evidence matches a seat", async function () {
    const HistoryGame = loadGameWithHistory({
      "guest-acct": {
        id: "guest-acct",
        ip: ["9.9.9.9"],
        fingerprints: [],
      },
      "seat-acct": {
        id: "seat-acct",
        ip: ["9.9.9.9"],
        fingerprints: [],
      },
    });

    const seat = player({
      id: "p1",
      connectionAccountId: "seat-acct",
      connectionIp: "9.9.9.9",
    });
    const game = makeGame(HistoryGame, { players: [seat] });
    const guestCurrentDifferent = {
      id: "guest-acct",
      guest: true,
      ip: "8.8.8.8",
      fingerprint: null,
    };
    expect((await game.guestSeatPriority(guestCurrentDifferent, false)).allowed).to.equal(false);
    expect(await game.hasConflictingSeat(guestCurrentDifferent)).to.equal(true);

    const seat2 = player({
      id: "p1",
      connectionAccountId: "seat-acct",
      connectionIp: "7.7.7.7",
    });
    const game2 = makeGame(HistoryGame, { players: [seat2] });
    const guestCurrentMatchesSeatStored = {
      id: "guest-acct",
      guest: true,
      ip: "9.9.9.9",
      fingerprint: null,
    };
    expect(
      (await game2.guestSeatPriority(guestCurrentMatchesSeatStored, false)).allowed
    ).to.equal(false);
  });

  it("refuses guests when only previously recorded fingerprint evidence matches a seat", async function () {
    const fp = { platform: "web", stable: "s1", unstable: "u1" };
    const HistoryGame = loadGameWithHistory({
      "guest-acct": {
        id: "guest-acct",
        ip: [],
        fingerprints: [{ ...fp, restrictDigest: DIGEST_A }],
      },
      "seat-acct": {
        id: "seat-acct",
        ip: [],
        fingerprints: [{ ...fp, restrictDigest: DIGEST_A }],
      },
    });

    const seatCurrent = player({
      id: "p1",
      connectionAccountId: "seat-acct",
      connectionIp: "9.9.9.9",
      connectionFingerprint: { platform: "web", stable: "s2", unstable: "u2" },
      connectionRestrictDigest: DIGEST_A,
    });
    const game = makeGame(HistoryGame, { players: [seatCurrent] });
    const guestStoredOnly = {
      id: "guest-acct",
      guest: true,
      ip: "8.8.8.8",
      fingerprint: { platform: "web", stable: "s3", unstable: "u3" },
      restrictDigest: DIGEST_B,
    };
    expect((await game.guestSeatPriority(guestStoredOnly, false)).allowed).to.equal(false);

    const seatStoredOnly = player({
      id: "p1",
      connectionAccountId: "seat-acct",
      connectionIp: "7.7.7.7",
      connectionFingerprint: { platform: "web", stable: "s4", unstable: "u4" },
      connectionRestrictDigest: DIGEST_B,
    });
    const game2 = makeGame(HistoryGame, { players: [seatStoredOnly] });
    const guestCurrentMatchesSeatStored = {
      id: "guest-acct",
      guest: true,
      ip: "8.8.8.8",
      fingerprint: { platform: "web", stable: "s5", unstable: "u5" },
      restrictDigest: DIGEST_A,
    };
    expect(
      (await game2.guestSeatPriority(guestCurrentMatchesSeatStored, false)).allowed
    ).to.equal(false);
  });

  it("displaces a guest using previously recorded evidence when an account joins", async function () {
    const fp = { platform: "web", stable: "s1", unstable: "u1" };
    const HistoryGame = loadGameWithHistory({
      "guest-acct": {
        id: "guest-acct",
        ip: ["9.9.9.9"],
        fingerprints: [{ ...fp, restrictDigest: DIGEST_A }],
      },
      "acct": {
        id: "acct",
        ip: [],
        fingerprints: [],
      },
    });
    const guestSeat = player({
      id: "g1",
      isGuestAccount: true,
      connectionAccountId: "guest-acct",
      connectionIp: "8.8.8.8",
      connectionFingerprint: { platform: "web", stable: "s2", unstable: "u2" },
      connectionRestrictDigest: DIGEST_B,
    });
    const game = makeGame(HistoryGame, { players: [guestSeat] });
    const joining = {
      id: "acct",
      guest: false,
      ip: "7.7.7.7",
      fingerprint: { platform: "web", stable: "s3", unstable: "u3" },
      restrictDigest: DIGEST_A,
    };
    const result = await game.guestSeatPriority(joining, false);
    expect(result.allowed).to.equal(true);
    expect(game.demoted).to.deep.equal([guestSeat]);
  });

  it("honors a separated pair for guest seats without exempting third accounts", async function () {
    const HistoryGame = loadGameWithHistory({
      guest: { id: "guest", ip: ["9.9.9.9"], fingerprints: [] },
      account: { id: "account", ip: ["9.9.9.9"], fingerprints: [] },
      third: { id: "third", ip: ["9.9.9.9"], fingerprints: [] },
    }, {
      "../../modules/accountUnlink": {
        async getUnlinkedAccountIds(id) {
          return id === "guest" ? ["account"] : id === "account" ? ["guest"] : [];
        },
      },
    });
    const account = player({ id: "a", connectionAccountId: "account", connectionIp: "9.9.9.9" });
    const game = makeGame(HistoryGame, { players: [account] });
    const guest = { id: "guest", guest: true, ip: "8.8.8.8" };
    expect((await game.guestSeatPriority(guest, false)).allowed).to.equal(true);
    expect(await game.hasConflictingSeat(guest)).to.equal(false);
    game.players.push(player({ id: "c", connectionAccountId: "third", connectionIp: "7.7.7.7" }));
    expect((await game.guestSeatPriority(guest, false)).allowed).to.equal(false);
    expect(await game.hasConflictingSeat(guest)).to.equal(true);

    const guestSeat = player({ id: "g", connectionAccountId: "guest", isGuestAccount: true, connectionIp: "9.9.9.9" });
    const reverse = makeGame(HistoryGame, { players: [guestSeat] });
    expect((await reverse.guestSeatPriority({ id: "account", ip: "9.9.9.9" }, false)).allowed).to.equal(true);
    expect(reverse.demoted).to.deep.equal([]);
    expect((await reverse.guestSeatPriority({ id: "third", ip: "9.9.9.9" }, false)).allowed).to.equal(true);
    expect(reverse.demoted).to.deep.equal([guestSeat]);
  });

  it("still ignores real-vs-real matches from stored evidence", async function () {
    const HistoryGame = loadGameWithHistory({
      "seat-acct": {
        id: "seat-acct",
        ip: ["9.9.9.9"],
        fingerprints: [],
      },
      "acct": {
        id: "acct",
        ip: ["9.9.9.9"],
        fingerprints: [],
      },
    });
    const seat = player({
      id: "p1",
      connectionAccountId: "seat-acct",
      connectionIp: "7.7.7.7",
    });
    const game = makeGame(HistoryGame, { players: [seat] });
    const joining = {
      id: "acct",
      guest: false,
      ip: "8.8.8.8",
      fingerprint: null,
    };
    const result = await game.guestSeatPriority(joining, false);
    expect(result.allowed).to.equal(true);
    expect(game.demoted).to.deep.equal([]);
  });

  it("counts finished guest games before the finished event and only once", async function () {
    const order = [];
    const updates = [];
    const GameSpy = loadGame({
      "../../db/models": {
        User: {
          updateOne(filter, update) {
            updates.push({ filter, update });
            return {
              async exec() {
                order.push("update");
              },
            };
          },
        },
      },
      "../../modules/logging": () => ({ error() {}, warn() {}, info() {} }),
    });
    const guest = player({ id: "g1", isGuestAccount: true });
    guest.user = { id: "guest-u", guest: true };
    const account = player({ id: "p1" });
    account.user = { id: "acct-u", guest: false };
    const bot = player({ id: "b1", isBot: true });
    bot.user = { id: "bot-u", guest: true };
    const game = makeGame(GameSpy, { players: [guest, account, bot] });
    game.isTest = false;
    game.countsForRankings = () => true;
    game.clearTimers = () => {};
    game.clearBotKudosTimers = () => {};
    game.broadcast = (event) => {
      if (event === "finished") order.push("finished");
    };
    game._doEndPostgame = async () => {
      order.push("persist");
    };

    await game.endPostgame();
    expect(updates).to.have.lengthOf(1);
    expect(updates[0].filter).to.deep.equal({ id: "guest-u", guest: true });
    expect(updates[0].update).to.deep.equal({ $inc: { guestGamesPlayed: 1 } });
    expect(order).to.deep.equal(["update", "finished", "persist"]);

    // A later postgame re-entry cannot count the same game twice.
    game._endPostgameStarted = false;
    await game.recordGuestGamesPlayed();
    expect(updates).to.have.lengthOf(1);
  });

  it("skips guest counting for tutorials, test games and bot games", async function () {
    const updates = [];
    const GameSpy = loadGame({
      "../../db/models": {
        User: {
          updateOne(filter, update) {
            updates.push({ filter, update });
            return { async exec() {} };
          },
        },
      },
      "../../modules/logging": () => ({ error() {}, warn() {}, info() {} }),
    });
    const guest = player({ id: "g1", isGuestAccount: true });
    guest.user = { id: "guest-u", guest: true };
    for (const setup of [
      { isTest: true, countsForRankings: () => true },
      { isTest: false, countsForRankings: () => false },
    ]) {
      const game = makeGame(GameSpy, { players: [guest] });
      game.isTest = setup.isTest;
      game.countsForRankings = setup.countsForRankings;
      await game.recordGuestGamesPlayed();
    }
    const tutorialGame = makeGame(GameSpy, { players: [guest] });
    tutorialGame.isTutorial = () => true;
    await tutorialGame.recordGuestGamesPlayed();
    expect(updates).to.have.lengthOf(0);
  });

  it("demotes by moving the seat to spectators deliberately and tells the guest", async function () {
    const moves = [];
    const alerts = [];
    const game = makeGame(Game);
    game.movePlayerToSpectator = async (p, options) => {
      moves.push({ p, options });
    };
    game.canSpectateOmnisciently = async () => false;
    game.spectatorJoinRefusal = async () => null;
    game.findSpectator = () => ({ sendAlert: (text) => alerts.push(text) });
    const guestSeat = player({
      id: "g1",
      isGuestAccount: true,
      connectionIp: "1.2.3.4",
      user: { id: "g1" },
    });
    game.players = { [guestSeat.id]: guestSeat };
    await Game.prototype.demoteGuestToSpectator.call(game, guestSeat);
    expect(moves.length).to.equal(1);
    expect(moves[0].p).to.equal(guestSeat);
    expect(moves[0].options).to.deep.equal({ deliberate: true });
    expect(alerts[0]).to.match(/moved to spectators/);
  });

  it("blocks competitive seats and the guest game limit in seatBlockReason", async function () {
    const game = makeGame(Game);
    game.competitive = true;
    const reason = await game.seatBlockReason({ id: "g1", guest: true });
    expect(reason).to.match(/Competitive games require an account/);

    const limitedGame = loadGame({
      "../../db/models": {
        User: {
          findOne() {
            return {
              select() {
                return {
                  async lean() {
                    return { guestGamesPlayed: 20 };
                  },
                };
              },
            };
          },
        },
        LeavePenalty: { findOne() { return { select: async () => null }; } },
      },
    });
    const limited = makeGame(limitedGame);
    const limitReason = await limited.seatBlockReason({ id: "g1", guest: true });
    expect(limitReason).to.match(/Create an account to keep playing/);

    const freshGame = loadGame({
      "../../db/models": {
        User: {
          findOne() {
            return {
              select() {
                return {
                  async lean() {
                    return { guestGamesPlayed: 19 };
                  },
                };
              },
            };
          },
        },
        LeavePenalty: { findOne() { return { select: async () => null }; } },
      },
    });
    const fresh = makeGame(freshGame);
    expect(await fresh.seatBlockReason({ id: "g1", guest: true })).to.equal(null);
  });
});
