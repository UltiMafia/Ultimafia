const dotenv = require("dotenv").config();
const chai = require("chai"),
  should = chai.should(),
  expect = chai.expect;
const db = require("../../db/db");
const { DocSave } = require("../../db/models");
const redis = require("../../modules/redis");
const shortid = require("shortid");
const Game = require("../../Games/types/Mafia/Game");
const User = require("../../Games/core/User");
const Socket = require("../../lib/sockets").TestSocket;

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
  var users = [];

  for (let i = 0; i < amt; i++) users.push(makeUser());

  return users;
}

async function makeGame(setup, stateLength) {
  stateLength = stateLength || 0;

  const users = makeUsers(setup.total);
  const game = new Game({
    id: shortid.generate(),
    hostId: users[0].id,
    settings: {
      setup: setup,
      stateLengths: {
        Day: stateLength,
        Night: stateLength,
      },
      pregameCountdownLength: 0,
    },
    isTest: true,
  });

  await game.init();

  // onClientEvent replays past meetings to listeners attached after the game
  // started, and the vote dedupe above keeps that to one vote per meeting. A
  // vote cast while a transition is already running (a meeting created by
  // that transition is answered immediately) can still chain transitions on
  // the stack. Let the transition finish, then take one queued advance.
  // A vote makes the game send the updated meeting to its members, and the
  // test listeners vote on every "meeting" event, so the same meeting would
  // be voted on again forever. Count one vote per meeting per state.
  for (const user of users) {
    const socket = user.socket;
    const sendToServer = socket.sendToServer.bind(socket);
    const votedMeetings = new Set();

    socket.sendToServer = (eventName, data) => {
      if (eventName === "vote" && data && data.meetingId) {
        const key = `${game.currentState}:${data.meetingId}`;
        if (votedMeetings.has(key)) return;
        votedMeetings.add(key);
      }
      return sendToServer(eventName, data);
    };
  }

  let advancing = false;
  let queued = false;
  const advance = game.gotoNextState.bind(game);
  game.gotoNextState = () => {
    if (advancing) {
      if (!queued) {
        queued = true;
        setImmediate(() => {
          queued = false;
          game.gotoNextState();
        });
      }
      return;
    }

    advancing = true;
    try {
      advance();
    } finally {
      advancing = false;
    }
  };

  for (let user of users) await game.userJoin(user);

  return game;
}

function getRoles(game) {
  var roles = {};

  for (let player of game.players) {
    let roleName = player.role.name;

    if (!roles[roleName]) roles[roleName] = player;
    else if (Array.isArray(roles[roleName])) roles[roleName].push(player);
    else {
      let existingPlayer = roles[roleName];
      roles[roleName] = [];
      roles[roleName].push(existingPlayer);
      roles[roleName].push(player);
    }
  }

  return roles;
}

function addListenerToPlayer(player, eventName, action) {
  player.user.socket.onClientEvent(eventName, action);
}

function addListenerToPlayers(players, eventName, action) {
  for (let player of players) addListenerToPlayer(player, eventName, action);
}

function addListenerToRoles(game, roleNames, eventName, action) {
  const players = game.players.filter(
    (p) => roleNames.indexOf(p.role.name) != -1
  );
  addListenerToPlayers(players, eventName, action);
}

function gameHasAlert(game, alertMsg, roleName) {
  let hasAlert = false;

  Object.values(game.history.states)
    .flatMap((s) => s.alerts)
    .forEach((alert) => {
      if (alert.content?.includes(alertMsg)) {
        if (roleName == undefined) {
          hasAlert = true;
          return;
        }

        alert.recipients.forEach((r) => {
          if (r.role.name === roleName) {
            hasAlert = true;
            return;
          }
        });
      }
    });

  return hasAlert;
}

function waitForResult(check) {
  return new Promise((resolve, reject) => {
    var interval = setInterval(() => {
      try {
        if (check()) {
          clearInterval(interval);
          resolve();
        }
      } catch (e) {
        reject(e);
      }
    }, 100);
  });
}

function waitForGameEnd(game) {
  return waitForResult(() => game.finished);
}

describe("Games/Mafia", function () {
  describe("Villager and Mafioso", function () {
    it("should make the village win when the mafia is condemned", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = { total: 3, roles: [{ Villager: 2, Mafioso: 1 }] };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.not.exist(game.winners.groups["Mafia"]);
      should.exist(game.winners.groups["Village"]);
      game.winners.groups["Village"].should.have.lengthOf(2);
    });

    it("should make the mafia win when the mafia outnumbers the village", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = { total: 3, roles: [{ Villager: 2, Mafioso: 1 }] };
      const game = await makeGame(setup);

      addListenerToRoles(game, ["Mafioso"], "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: meeting.targets[0],
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.not.exist(game.winners.groups["Village"]);
      should.exist(game.winners.groups["Mafia"]);
      game.winners.groups["Mafia"].should.have.lengthOf(1);
    });

    it("should show the first unblocked mafia kill voter to watchers", async function () {
      this.timeout(10000);

      await db.promise;
      await redis.client.flushdbAsync();

      // Two Mafiosi, not three: with three, killing the Villager gives the
      // Mafia parity immediately and the game ends before the Watcher's
      // after-resolve action can report the visitors.
      const setup = {
        total: 6,
        roles: [{ Watcher: 1, Drunk: 1, Villager: 2, Mafioso: 2 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);
      const mafiosi = roles["Mafioso"];
      const target = roles["Villager"][0];

      addListenerToPlayer(roles["Watcher"], "meeting", function (meeting) {
        if (meeting.name == "Watch") {
          this.sendToServer("vote", {
            selection: target.id,
            meetingId: meeting.id,
          });
        }
      });

      addListenerToPlayer(roles["Drunk"], "meeting", function (meeting) {
        if (meeting.name == "Block") {
          this.sendToServer("vote", {
            selection: mafiosi[0].id,
            meetingId: meeting.id,
          });
        }
      });

      for (let mafioso of mafiosi) {
        addListenerToPlayer(mafioso, "meeting", function (meeting) {
          if (meeting.name == "Mafia Kill") {
            this.sendToServer("vote", {
              selection: target.id,
              meetingId: meeting.id,
            });
          }
        });
      }

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: mafiosi[0].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);

      gameHasAlert(
        game,
        `${target.name} was visited by ${mafiosi[1].name}`,
        "Watcher"
      ).should.be.true;
      gameHasAlert(
        game,
        `${target.name} was visited by ${mafiosi[0].name}`,
        "Watcher"
      ).should.be.false;
    });

    it("should allow the game to continue after a death", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = { total: 4, roles: [{ Villager: 3, Mafioso: 1 }] };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: meeting.targets[0],
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.not.exist(game.winners.groups["Mafia"]);
      should.exist(game.winners.groups["Village"]);
      game.winners.groups["Village"].should.have.lengthOf(3);
    });

    // with the addition of kicks #485, this will just wait for everyone to vote
    /*
        it("should still end with everyone AFK", async function () {
            await db.promise;
            await redis.client.flushdbAsync();

            const setup = { total: 3, roles: [{ "Villager": 2, "Mafioso": 1 }] };
            const game = await makeGame(setup);

            await waitForGameEnd(game);
        });*/
  });

  describe("Arms Dealer", function () {
    it("should make the village win when the mafia is shot", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, "Arms Dealer": 1, Mafioso: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Give Gun") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Shoot Gun") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.not.exist(game.winners.groups["Mafia"]);
      should.exist(game.winners.groups["Village"]);
      game.winners.groups["Village"].should.have.lengthOf(2);
    });
  });

  describe("Poisoner", function () {
    it("should kill a villager with poison and make the mafia win", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = { total: 3, roles: [{ Villager: 2, Chemist: 1 }] };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Poison") {
          this.sendToServer("vote", {
            selection: roles["Villager"][0].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Mafia"]);
      should.not.exist(game.winners.groups["Village"]);
      game.winners.groups["Mafia"].should.have.lengthOf(1);
    });
  });

  describe("Fool", function () {
    it("can joint with mafia", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = { total: 3, roles: [{ Villager: 1, Fool: 1, Mafioso: 1 }] };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Fool"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Fool"]);
      should.exist(game.winners.groups["Mafia"]);
      should.not.exist(game.winners.groups["Village"]);
      game.winners.groups["Fool"].should.have.lengthOf(1);
    });
  });

  describe("Werewolf", function () {
    it("should make the Cult win when a lycan kills someone", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = { total: 3, roles: [{ Villager: 2, Werewolf: 1 }] };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Wolf Bite") {
          this.sendToServer("vote", {
            selection: roles["Villager"][0].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Cult"]);
      should.not.exist(game.winners.groups["Village"]);
      game.winners.groups["Cult"].should.have.lengthOf(1);
    });

    it("should make the Werewolf invincible during a full moon", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Werewolf: 1, Mafioso: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Wolf Bite") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Mafia Kill") {
          // Full Moon is set by the role's "state" listener, which runs after
          // this meeting is sent. Read it on the next tick, before the phase
          // clock advances.
          const socket = this;
          const meetingId = meeting.id;
          process.nextTick(() => {
            const selection = game.stateEvents["Full Moon"]
              ? roles["Werewolf"].id
              : "*";
            socket.sendToServer("vote", { selection, meetingId });
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Cult"]);
      should.not.exist(game.winners.groups["Village"]);
      should.not.exist(game.winners.groups["Mafia"]);
      game.winners.groups["Cult"].should.have.lengthOf(1);
    });
  });

  describe("Explosive", function () {
    it("should make the mafia die when the explosive villager is killed", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ "Villager:Explosive": 2, Mafioso: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Villager"][0].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Village"]);
      should.not.exist(game.winners.groups["Mafia"]);
      game.winners.groups["Village"].should.have.lengthOf(2);
    });
  });

  describe("Bomb", function () {
    async function attackBomb(leader, save) {
      await db.promise;
      await redis.client.flushdbAsync();
      const game = await makeGame(
        { total: 4, roles: [{ [leader]: 1, Villager: 1, Doctor: 1, Cop: 1 }] },
        60000
      );
      const roles = getRoles(game);
      const killer = roles[leader];
      const holder = roles.Villager;
      holder.holdItem("Bomb");
      function vote(player, name, selection) {
        const meeting = game.getMeetingByName(name);
        meeting.vote(meeting.members[player.id], selection);
        expect(meeting.votes[player.id], name).to.equal(selection);
      }

      vote(killer, "Mafia Kill", holder.id);
      if (leader === "Disguiser") vote(killer, "Steal Identity", "Yes");
      vote(roles.Doctor, "Save", roles[save]?.id ?? "*");
      vote(roles.Cop, "Investigate", "*");
      if (!game.finished && game.getStateName() === "Night") game.gotoNextState();
      game.clearTimers();
      return { holder, killer };
    }

    for (const leader of ["Mafioso", "Disguiser"]) {
      it(`kills the ${leader} even when the Doctor saves the Bomb holder`, async function () {
        const { holder, killer } = await attackBomb(leader, "Villager");
        expect(holder.alive).to.equal(true);
        expect(killer.alive).to.equal(false);
        expect(holder.role.name).to.equal("Villager");
      });
    }

    it("kills only the holder when the Doctor saves the Mafioso", async function () {
      const { holder, killer } = await attackBomb("Mafioso", "Mafioso");
      expect(holder.alive).to.equal(false);
      expect(killer.alive).to.equal(true);
    });

    it("kills both unprotected players", async function () {
      const { holder, killer } = await attackBomb("Mafioso");
      expect(holder.alive).to.equal(false);
      expect(killer.alive).to.equal(false);
    });

    it("does not blow up a Ninja when the holder is saved", async function () {
      const { holder, killer } = await attackBomb("Ninja", "Villager");
      expect(holder.alive).to.equal(true);
      expect(killer.alive).to.equal(true);
    });
  });

  describe("Doctor", function () {
    it("should save the villager from dying", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Doctor: 1, Mafioso: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Save") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Village"]);
      should.not.exist(game.winners.groups["Mafia"]);
      game.winners.groups["Village"].should.have.lengthOf(2);
    });
  });

  describe("Seeker and Hider", function () {
    it("should make the Village win when the Hider is guessed", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Seeker: 1, Hider: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.actionName == "Guess Hider") {
          this.sendToServer("vote", {
            selection: roles["Hider"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Village"]);
      should.not.exist(game.winners.groups["Mafia"]);
      game.winners.groups["Village"].should.have.lengthOf(2);
    });

    it("should make the Mafia win when the Seeker is guessed", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Seeker: 1, Hider: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.actionName == "Guess Seeker") {
          this.sendToServer("vote", {
            selection: roles["Seeker"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Mafia"]);
      should.not.exist(game.winners.groups["Village"]);
      game.winners.groups["Mafia"].should.have.lengthOf(1);
    });
  });

  describe("Escort", function () {
    it("should block the Mafia kill", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Escort: 1, Mafioso: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Block") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Village"]);
      should.not.exist(game.winners.groups["Mafia"]);
      game.winners.groups["Village"].should.have.lengthOf(2);
    });
  });

  describe("Serial Killer and Vigilante", function () {
    it("should make the Mafioso win when the Serial Killer and Vigilante kill each other", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Vigilante: 1, "Serial Killer": 1, Mafioso: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Solo Kill") {
          if (meeting.members[0].id == roles["Serial Killer"].id) {
            this.sendToServer("vote", {
              selection: roles["Vigilante"].id,
              meetingId: meeting.id,
            });
          } else {
            this.sendToServer("vote", {
              selection: roles["Serial Killer"].id,
              meetingId: meeting.id,
            });
          }
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Mafia"]);
      should.not.exist(game.winners.groups["Village"]);
      should.not.exist(game.winners.groups["Serial Killer"]);
      game.winners.groups["Mafia"].should.have.lengthOf(1);
    });
  });

  describe("Witch", function () {
    it("should redirect the mafia kill from the Witch to the Villager", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Witch: 1, Mafioso: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Witch"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Control Actor") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Redirect to Target") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Mafia"]);
      should.exist(game.winners.groups["Cult"]);
      should.not.exist(game.winners.groups["Village"]);
      game.winners.groups["Mafia"].should.have.lengthOf(1);
      game.winners.groups["Cult"].should.have.lengthOf(1);
    });
  });

  describe("Driver", function () {
    it("should drive the Mafia kill to the Mafioso", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = { total: 3, roles: [{ Villager: 2, Driver: 1 }] };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Villager"][0].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Destination A") {
          this.sendToServer("vote", {
            selection: roles["Villager"][0].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Destination B") {
          this.sendToServer("vote", {
            selection: roles["Driver"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Village"]);
      should.not.exist(game.winners.groups["Mafia"]);
      game.winners.groups["Village"].should.have.lengthOf(2);
    });
  });

  /*
  describe("Monkey", function () {
    it("should make the Monkey get blown up by the bomb", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = { total: 3, roles: [{ Bomb: 1, Monkey: 1, Mafioso: 1 }] };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Bomb"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Steal Actions") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Mafia"]);
      should.not.exist(game.winners.groups["Village"]);
      game.winners.groups["Mafia"].should.have.lengthOf(1);
    });
  });*/

  describe("Armoured", function () {
    it("should prevent the Armoured Villager from being killed by the Mafia", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ "Villager:Bulletproof": 2, Mafioso: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Village"]);
      should.not.exist(game.winners.groups["Mafia"]);
      game.winners.groups["Village"].should.have.lengthOf(2);
    });

    it("should kill the Armoured villager after two nights", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ "Villager:Bulletproof": 1, Cthulhu: 1, Mafioso: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Mafia"]);
      should.not.exist(game.winners.groups["Village"]);
      game.winners.groups["Mafia"].should.have.lengthOf(1);
    });
  });

  describe("Blacksmith", function () {
    it("should prevent the person with armor from dying", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Blacksmith: 1, Mafioso: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Give Armor") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Village"]);
      should.not.exist(game.winners.groups["Mafia"]);
      game.winners.groups["Village"].should.have.lengthOf(2);
    });

    it("saboteur should override blacksmith armour", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Blacksmith: 1, Saboteur: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (
          meeting.name == "Give Armor" ||
          meeting.name == "Mafia Kill" ||
          meeting.name == "Sabotage"
        ) {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.not.exist(game.winners.groups["Village"]);
      should.exist(game.winners.groups["Mafia"]);
      game.winners.groups["Mafia"].should.have.lengthOf(1);
    });
  });

  describe("Fabricator", function () {
    it("armour does not work", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 2, Fabricator: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        let r = meeting.name;
        if (meeting.name == "Choose Broken Item") {
          this.sendToServer("vote", {
            selection: "Armor",
            meetingId: meeting.id,
          });
        } else if (
          meeting.name == "Give Broken Item" ||
          meeting.name == "Mafia Kill"
        ) {
          this.sendToServer("vote", {
            selection: roles["Villager"][0].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.not.exist(game.winners.groups["Village"]);
      should.exist(game.winners.groups["Mafia"]);
      game.winners.groups["Mafia"].should.have.lengthOf(1);
    });

    it("mechanic can fix armour", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Mechanic: 1, Fabricator: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Fabricator"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Choose Broken Item") {
          this.sendToServer("vote", {
            selection: "Armor",
            meetingId: meeting.id,
          });
        } else if (
          meeting.name == "Give Broken Item" ||
          meeting.name == "Mafia Kill" ||
          meeting.name == "Fix Items"
        ) {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Village"]);
      should.not.exist(game.winners.groups["Mafia"]);
      game.winners.groups["Village"].should.have.lengthOf(2);
    });
  });

  describe("Granny", function () {
    it("should kill the Mafioso upon visit", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Granny: 1, Mafioso: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Granny"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Village"]);
      should.not.exist(game.winners.groups["Mafia"]);
      roles["Granny"].alive.should.be.true;
      game.winners.groups["Village"].should.have.lengthOf(2);
    });

    it("should save the Mafioso from dying and condemn the Granny", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = { total: 3, roles: [{ Doctor: 1, Granny: 1, Mafioso: 1 }] };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Granny"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Save") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Granny"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Mafia"]);
      should.not.exist(game.winners.groups["Village"]);
      game.winners.groups["Mafia"].should.have.lengthOf(1);
    });
  });

  describe("Hunter", function () {
    it("should kill the Mafioso when the Hunter is condemned", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Hunter: 1, Mafioso: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Hunter"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Get Revenge") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Village"]);
      should.not.exist(game.winners.groups["Mafia"]);
      game.winners.groups["Village"].should.have.lengthOf(2);
    });
  });

  describe("Survivor", function () {
    it("should win when alive among winning team", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Survivor: 1, Mafioso: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.not.exist(game.winners.groups["Village"]);
      should.exist(game.winners.groups["Mafia"]);
      should.exist(game.winners.groups["Survivor"]);
      game.winners.groups["Survivor"].should.have.lengthOf(1);
    });

    it("should win when last alive", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ "Serial Killer": 1, Survivor: 1, Mafioso: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Serial Killer"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Solo Kill") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.not.exist(game.winners.groups["Serial Killer"]);
      should.not.exist(game.winners.groups["Mafia"]);
      should.exist(game.winners.groups["Survivor"]);
      game.winners.groups["Survivor"].should.have.lengthOf(1);
    });

    it("should not win when dead", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Survivor: 1, Mafioso: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Survivor"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.not.exist(game.winners.groups["Village"]);
      should.not.exist(game.winners.groups["Survivor"]);
      should.exist(game.winners.groups["Mafia"]);
    });
  });

  describe("Apothecary", function () {
    it("protects the Apothecary from the Werewolf's bite", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Apothecary: 1, Werewolf: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Wolf Bite") {
          this.sendToServer("vote", {
            selection: roles["Apothecary"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Werewolf"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.not.exist(game.winners.groups["Cult"]);
      should.exist(game.winners.groups["Village"]);

      const apothecary = roles["Apothecary"];
      apothecary.alive.should.be.true;
    });
  });

  describe("Freemason", function () {
    it("should win upon converting the Leech", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = { total: 3, roles: [{ Freemason: 2, Leech: 1 }] };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Masons") {
          this.sendToServer("vote", {
            selection: roles["Leech"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.not.exist(game.winners.groups["Cult"]);
      should.exist(game.winners.groups["Village"]);
    });

    it("should lose upon trying to convert the Mafioso", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = { total: 3, roles: [{ Freemason: 2, Mafioso: 1 }] };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Masons") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.not.exist(game.winners.groups["Village"]);
      should.exist(game.winners.groups["Mafia"]);
    });
  });

  describe("Cultist", function () {
    it("should kill all Cultists if the leader dies", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = { total: 5, roles: [{ Villager: 4, Cultist: 1 }] };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Cultists") {
          this.sendToServer("vote", {
            selection: roles["Villager"][0].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Cultist"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.not.exist(game.winners.groups["Cult"]);
      should.exist(game.winners.groups["Village"]);
    });
  });

  describe("Jailer", function () {
    it("should jail and kill the Mafia", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Jailer: 1, Mafioso: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Jail Target") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Jail") {
          this.sendToServer("vote", {
            selection: "Yes",
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Village"]);
      should.not.exist(game.winners.groups["Mafia"]);
    });
  });

  describe("Alien", function () {
    it("should win when everyone is probed", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Alien: 1, Mafioso: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Probe") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Alien"]);
      should.exist(game.winners.groups["Mafia"]);
      should.not.exist(game.winners.groups["Town"]);
      game.winners.players.should.have.lengthOf(2);
    });
  });

  describe("Gunrunner", function () {
    it("should make the Mafia win when the Village is shot", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Hunter: 1, Gunrunner: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Give Tommy Gun") {
          this.sendToServer("vote", {
            selection: roles["Hunter"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Shoot Gun") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Mafia"]);
      should.not.exist(game.winners.groups["Village"]);
      game.winners.groups["Mafia"].should.have.lengthOf(1);
    });
  });

  describe("Loud", function () {
    it("should shout visitors when LM is visited during the night", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Detective: 1, Mafioso: 1, "Villager:Loud": 1 }],
      };
      const game = await makeGame(setup, 3);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Learn Role") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      gameHasAlert(game, "Curses!").should.be.true;
    });
  });

  describe("Lover", function () {
    it("If successful, both lover and target should receive notice", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Mafioso: 1, Lover: 1 }],
      };
      const game = await makeGame(setup, 3);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name === "Love Forever") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      let targetHasMessage = false;
      let loverHasMessage = false;

      Object.values(game.history.states)
        .flatMap((m) => m.alerts)
        .forEach((alert) => {
          if (alert.content.includes("fall in love")) {
            alert.recipients.forEach((r) => {
              if (r.role.name === "Villager") {
                targetHasMessage = true;
              } else if (r.role.name === "Lover") {
                loverHasMessage = true;
              }
            });
          }

          if (targetHasMessage && loverHasMessage) {
            return;
          }
        });

      (targetHasMessage && loverHasMessage).should.be.true;
    });
  });

  describe("Nomad", function () {
    it("should win with mafia when it follows mafia", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Mafioso: 1, Nomad: 1 }],
      };
      const game = await makeGame(setup, 3);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Align With") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Mafia"]);
      game.winners.groups["Mafia"].should.have.lengthOf(1);
      should.exist(game.winners.groups["Nomad"]);
      game.winners.groups["Nomad"].should.have.lengthOf(1);
      should.not.exist(game.winners.groups["Village"]);
    });

    it("should win with village when it follows village", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Mafioso: 1, Nomad: 1 }],
      };
      const game = await makeGame(setup, 3);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Align With") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Village"]);
      game.winners.groups["Village"].should.have.lengthOf(1);
      should.exist(game.winners.groups["Nomad"]);
      game.winners.groups["Nomad"].should.have.lengthOf(1);
      should.not.exist(game.winners.groups["Mafia"]);
    });
  });

  describe("Caroler", function () {
    it("janitor should get carol when it does not visit", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Caroler: 1, Janitor: 1 }],
      };
      const game = await makeGame(setup, 3);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Sing Carol") {
          this.sendToServer("vote", {
            selection: roles["Janitor"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Clean Death") {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Janitor"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      gameHasAlert(
        game,
        "You see a merry Caroler outside your house!",
        "Janitor"
      ).should.be.true;
    });
  });

  describe("Bodyguard", function () {
    it("should kill all attackers and save the celebrity", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 4,
        roles: [{ Celebrity: 1, Mafioso: 1, "Serial Killer": 1, Bodyguard: 1 }],
      };
      const game = await makeGame(setup, 3);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Celebrity"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Solo Kill") {
          this.sendToServer("vote", {
            selection: roles["Celebrity"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Night Bodyguard") {
          this.sendToServer("vote", {
            selection: roles["Celebrity"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Village"]);
      game.winners.groups["Village"].should.have.lengthOf(2);
      roles["Bodyguard"].alive.should.be.false;
      roles["Celebrity"].alive.should.be.true;
      should.not.exist(game.winners.groups["Mafia"]);
      should.not.exist(game.winners.groups["Serial Killer"]);
    });
  });

  describe("Creepy Girl", function () {
    it("wins when doll holder dies", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 4,
        roles: [
          { Villager: 1, Thief: 1, "Serial Killer": 1, "Creepy Girl": 1 },
        ],
      };
      const game = await makeGame(setup, 3);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Give Doll") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Steal From") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Solo Kill") {
          this.sendToServer("vote", {
            selection: roles["Thief"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Creepy Girl"]);
      game.winners.groups["Creepy Girl"].should.have.lengthOf(1);
      should.not.exist(game.winners.groups["Village"]);
      should.not.exist(game.winners.groups["Mafia"]);
    });
  });

  describe("Surgeon", function () {
    it("prevents kill, kills attacker and prevents convert", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 4,
        roles: [{ Villager: 1, Surgeon: 1, "Serial Killer": 1, Freemason: 1 }],
      };
      const game = await makeGame(setup, 3);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Save") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Solo Kill") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Masons") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);

      should.not.exist(game.winners.groups["Serial Killer"]);
      should.exist(game.winners.groups["Village"]);
      should.exist(getRoles(game)["Villager"]);
    });
  });

  describe("Comedian", function () {
    it("tells joke", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Comedian: 1, Villager: 1, Cthulhu: 1 }],
      };
      const game = await makeGame(setup, 3);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Tell Joke") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Comedian"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      gameHasAlert(game, "walk into a bar", "Villager").should.be.true;
    });
  });

  describe("Trapper", function () {
    it("kills mafia, cop will learn role", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 4,
        roles: [{ Villager: 1, Trapper: 1, Cop: 1, Mafioso: 1 }],
      };
      const game = await makeGame(setup, 3);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Trap") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Investigate") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Village"]);
      should.not.exist(game.winners.groups["Mafia"]);
      gameHasAlert(game, "is the Trapper", "Cop").should.be.true;
    });
  });

  describe("Journalist", function () {
    it("can get cop report", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Cop: 1, Journalist: 1, Cthulhu: 1 }],
      };
      const game = await makeGame(setup, 3);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Investigate") {
          this.sendToServer("vote", {
            selection: roles["Cthulhu"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Receive Reports") {
          this.sendToServer("vote", {
            selection: roles["Cop"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Cthulhu"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      gameHasAlert(game, "is Guilty", "Journalist").should.be.true;
    });
  });

  describe("Psychic", function () {
    it("learns a player's role through its current See meeting", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Villager: 1, Mafioso: 1, Psychic: 1 }],
      };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "See") {
          this.sendToServer("vote", {
            selection: "1 Player Role",
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Village"]);
      gameHasAlert(game, ":invest:", "Psychic").should.be.true;
    });

  });

  describe("Miller", function () {
    it("should appear as mafioso without modifier to detective", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Detective: 1, Miller: 1, Mafioso: 1 }],
      };
      const game = await makeGame(setup, 3);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Learn Role") {
          this.sendToServer("vote", {
            selection: roles["Miller"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Mafioso"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      gameHasAlert(game, "'s Role is Mafioso.").should.be.true;
    });
  });

  describe("Gun modifiers", function () {
    for (const [modifier, target, dies] of [
      ["Loyal", "Mafioso", false],
      ["Disloyal", "Mafioso", true],
    ]) {
      it(`${dies ? "kills" : "spares"} a ${target} shot by a ${modifier} Sheriff`, async function () {
        await db.promise;
        await redis.client.flushdbAsync();
        const lineup = { [`Sheriff:${modifier}`]: 1, Villager: 2, Mafioso: 1, Godfather: 1 };
        const game = await makeGame({ total: 5, roles: [lineup] }, 60000);
        const roles = getRoles(game);
        [roles.Villager] = roles.Villager;
        game.clearTimers();
        const kill = game.getMeetingByName("Mafia Kill");
        for (const role of ["Mafioso", "Godfather"])
          kill.vote(kill.members[roles[role].id], "*");
        if (game.getStateName() === "Night") game.gotoNextState();
        game.clearTimers();
        const meeting = game.getMeetingByName("Shoot Gun");
        meeting.vote(meeting.members[roles.Sheriff.id], roles[target].id);
        expect(roles[target].alive).to.equal(!dies);
        expect(
          gameHasAlert(game, "Your gun has no effect on your target!", "Sheriff")
        ).to.equal(!dies);
        game.clearTimers();
      });
    }
  });

  describe("Disguiser", function () {
    async function playNight({
      bomb = false,
      save,
      victim = "Villager",
      killOrder = ["Disguiser"],
    } = {}) {
      await db.promise;
      await redis.client.flushdbAsync();
      const lineup = { Disguiser: 1, Villager: 1, Cop: 1, Doctor: 1, Tracker: 1 };
      if (killOrder.includes("Janitor")) {
        lineup.Janitor = 1;
        lineup.Watcher = 1;
      }
      const game = await makeGame(
        { total: Object.keys(lineup).length, roles: [lineup] },
        60000
      );
      const roles = getRoles(game);
      const { Disguiser, Villager, Cop, Doctor } = roles;
      game.clearTimers();
      if (bomb) Villager.holdItem("Bomb");
      let protectedFromBomb;
      game.events.on("immune", (action, player) => {
        if (action.hasLabel("bomb")) protectedFromBomb = player.id;
      });

      function vote(player, name, selection) {
        const meeting = game.getMeetingByName(name);
        meeting.vote(meeting.members[player.id], selection);
        expect(meeting.votes[player.id], name).to.equal(selection);
      }

      for (const role of killOrder)
        vote(roles[role], "Mafia Kill", roles[victim].id);
      if (roles.Janitor) {
        vote(roles.Janitor, "Clean Death", bomb ? "No" : "Yes");
        vote(roles.Watcher, "Watch", roles[victim].id);
      }
      vote(Disguiser, "Steal Identity", "Yes");
      vote(Cop, "Investigate", Disguiser.id);
      vote(Doctor, "Save", save ? roles[save].id : "*");
      vote(roles.Tracker, "Track", Disguiser.id);
      if (game.getStateName() === "Night" && !game.finished) game.gotoNextState();
      game.clearTimers();
      return { game, ...roles, protectedFromBomb };
    }

    for (const [victim, report] of [
      ["Cop", "After investigating, you learn that"],
      ["Tracker", ":track:"],
    ]) {
      it(`keeps the cleaned ${victim}'s report private after a guise`, async function () {
        const { game, Disguiser, Janitor, [victim]: stolenSeat } = await playNight({
          victim,
          killOrder: ["Disguiser", "Janitor"],
        });
        expect(stolenSeat.connectionAccountId).to.equal(Disguiser.user.id);
        expect(Disguiser.connectionAccountId).to.equal(stolenSeat.user.id);
        expect(Disguiser.alive).to.equal(false);
        expect(Janitor.role.cleanedPlayer.id).to.equal(Disguiser.id);
        expect(gameHasAlert(game, report, "Disguiser")).to.equal(false);
        expect(gameHasAlert(game, report, victim)).to.equal(true);
      });
    }

    it("reports the original name and guilt to the Cop on a successful guise", async function () {
      const { game, Disguiser, Villager } = await playNight();
      expect(Disguiser.alive).to.equal(false);
      expect(Villager.role.name).to.equal("Disguiser");
      expect(gameHasAlert(game, `${Disguiser.name} is Guilty!`, "Cop")).to.equal(
        true
      );
      expect(Disguiser.getRoleAppearance()).to.equal("Villager");
    });

    it("reports the original visit to the Tracker", async function () {
      const { game, Disguiser, Villager } = await playNight();
      expect(
        gameHasAlert(game, `${Disguiser.name} visited ${Villager.name}`, "Tracker")
      ).to.equal(true);
    });

    it("cleans the dead victim but reports the original visit to the Watcher", async function () {
      const { game, Disguiser, Villager, Janitor } = await playNight({
        killOrder: ["Disguiser", "Janitor"],
      });
      expect(Disguiser.alive).to.equal(false);
      expect(Janitor.role.cleanedPlayer.id).to.equal(Disguiser.id);
      expect(gameHasAlert(game, "'s role is Villager.", "Janitor")).to.equal(true);
      expect(
        gameHasAlert(
          game,
          `${Villager.name} was visited by ${Disguiser.name} during the night.`,
          "Watcher"
        )
      ).to.equal(true);
    });

    for (const killOrder of [
      ["Janitor", "Disguiser"],
      ["Disguiser", "Janitor"],
    ]) {
      it(`retaliates against the ${killOrder[0]} who voted for the Bomb first`, async function () {
        const { Disguiser, Villager, Janitor } = await playNight({
          bomb: true,
          killOrder,
        });
        expect(Disguiser.alive).to.equal(false);
        expect(Villager.role.name).to.equal("Disguiser");
        expect(Villager.connectionAccountId).to.equal(Disguiser.user.id);
        expect(Janitor.alive).to.equal(killOrder[0] !== "Janitor");
        expect(Villager.alive).to.equal(killOrder[0] !== "Disguiser");
      });

      it(`kills only the leading ${killOrder[0]} when the Bomb holder is saved`, async function () {
        const { Disguiser, Villager, Janitor } = await playNight({
          bomb: true,
          save: "Villager",
          killOrder,
        });
        expect(Villager.alive).to.equal(true);
        expect(Villager.role.name).to.equal("Villager");
        expect(Disguiser.role.name).to.equal("Disguiser");
        expect(Disguiser.alive).to.equal(killOrder[0] !== "Disguiser");
        expect(Janitor.alive).to.equal(killOrder[0] !== "Janitor");
      });
    }

    it("kills both the Bomb holder and the Disguiser", async function () {
      const { game, Disguiser, Villager } = await playNight({ bomb: true });
      expect(Disguiser.alive).to.equal(false);
      expect(Villager.alive).to.equal(false);
      expect(game.finished).to.equal(true);
    });

    it("prevents the kill and guise when the Doctor saves an ordinary victim", async function () {
      const { Disguiser, Villager } = await playNight({ save: "Villager" });
      expect(Disguiser.alive).to.equal(true);
      expect(Villager.alive).to.equal(true);
      expect(Disguiser.role.name).to.equal("Disguiser");
      expect(Villager.role.name).to.equal("Villager");
    });

    it("protects the disguised killer, not the Bomb holder, on a Doctor save", async function () {
      const saves = new Map();
      const recordSave = (doc) => saves.set(doc.saverId, doc.userId);
      DocSave.on("save", recordSave);
      try {
        const { Disguiser, Villager, Doctor, protectedFromBomb } = await playNight({
          bomb: true,
          save: "Disguiser",
        });
        expect(protectedFromBomb).to.equal(Villager.id);
        expect(Disguiser.alive).to.equal(false);
        expect(Villager.alive).to.equal(true);
        expect(Villager.role.name).to.equal("Disguiser");
        expect(Villager.connectionAccountId).to.equal(Disguiser.user.id);
        await waitForResult(() => saves.has(Doctor.user.id));
        expect(saves.get(Doctor.user.id)).to.equal(Disguiser.user.id);
      } finally {
        DocSave.off("save", recordSave);
      }
    });

    for (const leaveEarly of [true, false]) {
      it(`releases the victim's account ${leaveEarly ? "during the guise" : "at game end"} without clearing a new game`, async function () {
        const { game, Disguiser, Villager } = await playNight();
        const victimId = Villager.user.id;
        const killerId = Disguiser.user.id;
        const nextGame = shortid.generate();
        expect(Disguiser.connectionAccountId).to.equal(victimId);
        expect(await redis.inGame(victimId)).to.equal(game.id);
        if (leaveEarly) {
          await game.userLeave(victimId);
          expect(await redis.inGame(victimId)).to.equal(false);
          expect(await redis.inGame(killerId)).to.equal(game.id);
          await redis.joinGame(victimId, nextGame, false, false);
        }

        Villager.kill("condemn");
        const [finished, winners] = game.checkWinConditions();
        expect(finished).to.equal(true);
        expect(Villager.connectionAccountId).to.equal(victimId);
        await game.endGame(winners);
        expect(await redis.inGame(killerId)).to.equal(false);
        if (!leaveEarly) {
          expect(await redis.inGame(victimId)).to.equal(false);
          await redis.joinGame(victimId, nextGame, false, false);
        }
        expect(await redis.inGame(victimId)).to.equal(nextGame);
      });
    }

    it("should evade a direct kill when it disguises", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Disguiser: 1, Villager: 1, "Serial Killer": 1 }],
      };
      const game = await makeGame(setup, 3);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Solo Kill") {
          this.sendToServer("vote", {
            selection: roles["Disguiser"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Serial Killer"].id,
            meetingId: meeting.id,
          });
          game.pl;
        } else if (meeting.name == "Steal Identity") {
          this.sendToServer("vote", {
            selection: "Yes",
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Mafia"]);
      should.not.exist(game.winners.groups["Serial Killer"]);
      should.not.exist(game.winners.groups["Village"]);
    });
    it("should not kill armored targets by itself", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Disguiser: 1, Villager: 1, Blacksmith: 1 }],
      };
      const game = await makeGame(setup, 3);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
          game.pl;
        } else if (meeting.name == "Steal Identity") {
          this.sendToServer("vote", {
            selection: "Yes",
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Give Armor") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Disguiser"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.not.exist(game.winners.groups["Mafia"]);
      should.exist(game.winners.groups["Village"]);
    });
    it("should convert instead of kill turncoats", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = {
        total: 3,
        roles: [{ Disguiser: 1, Villager: 1, Turncoat: 1 }],
      };
      const game = await makeGame(setup, 3);
      const roles = getRoles(game);

      addListenerToPlayers(game.players, "meeting", function (meeting) {
        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: roles["Turncoat"].id,
            meetingId: meeting.id,
          });
          game.pl;
        } else if (meeting.name == "Steal Identity") {
          this.sendToServer("vote", {
            selection: "Yes",
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: roles["Villager"].id,
            meetingId: meeting.id,
          });
        }
      });

      await waitForGameEnd(game);
      should.exist(game.winners.groups["Mafia"]);
      should.exist(game.winners.groups["Traitor"]);
      should.not.exist(game.winners.groups["Village"]);
    });
  });

  describe("Haunted Mask", function () {
    // The extra Mafia member keeps the game going after the attacker dies.
    async function attackHolder(attackerRole) {
      await db.promise;
      await redis.client.flushdbAsync();
      const lineup = { [attackerRole]: 1, Mafioso: 1, Cop: 1, Villager: 1, Doctor: 1, Tracker: 1 };
      const game = await makeGame({ total: 6, roles: [lineup] }, 60000);
      const roles = getRoles(game);
      const { [attackerRole]: Attacker, Mafioso, Cop, Villager, Doctor, Tracker } = roles;
      game.clearTimers();
      Cop.holdItem("Haunted Mask");

      function vote(player, name, selection) {
        const meeting = game.getMeetingByName(name);
        meeting.vote(meeting.members[player.id], selection);
        expect(meeting.votes[player.id], name).to.equal(selection);
      }

      vote(Attacker, "Mafia Kill", Cop.id);
      vote(Mafioso, "Mafia Kill", Cop.id);
      if (attackerRole === "Disguiser") vote(Attacker, "Steal Identity", "No");
      else vote(Attacker, "Learn Role", Villager.id);
      vote(Cop, "Investigate", Attacker.id);
      vote(Doctor, "Save", "*");
      vote(Tracker, "Track", Attacker.id);
      if (game.getStateName() === "Night" && !game.finished) game.gotoNextState();
      game.clearTimers();

      expect(game.finished).to.not.equal(true);
      expect(game.swaps).to.have.lengthOf(1);
      expect(Cop.alive).to.equal(false);
      expect(Cop.connectionAccountId).to.equal(Attacker.user.id);
      expect(Attacker.connectionAccountId).to.equal(Cop.user.id);
      return { game, Attacker, Cop };
    }

    function reportAccounts(game, report) {
      return Object.values(game.history.states)
        .flatMap((state) => state.alerts)
        .filter((alert) => alert.content?.includes(report))
        .flatMap((alert) => alert.recipients.map((r) => r.connectionAccountId));
    }

    it("sends the holder's pending report to the holder after the swap", async function () {
      const { game, Cop } = await attackHolder("Disguiser");
      expect(
        reportAccounts(game, "After investigating, you learn that")
      ).to.deep.equal([Cop.user.id]);
    });

    it("sends the attacker's pending report to the attacker after the swap", async function () {
      const { game, Attacker } = await attackHolder("Stalker");
      expect(reportAccounts(game, "'s Role is Villager")).to.deep.equal([
        Attacker.user.id,
      ]);
    });
  });

  describe("Templar", function () {
    it("should veg a Templar who does not vote in the Templar Meeting", async function () {
      await db.promise;
      await redis.client.flushdbAsync();

      const setup = { total: 4, roles: [{ Templar: 2, Villager: 1, Mafioso: 1 }] };
      const game = await makeGame(setup);
      const roles = getRoles(game);

      const templar0 = roles["Templar"][0];
      const templar1 = roles["Templar"][1];
      const voted = {};

      addListenerToPlayer(templar1, "meeting", function (meeting) {
        if (voted[meeting.id + ":" + this.id]) return;
        voted[meeting.id + ":" + this.id] = true;

        if (meeting.name == "Templar Meeting") {
          this.sendToServer("vote", {
            selection: "Yes",
            meetingId: meeting.id,
          });
        } else if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: meeting.targets[0],
            meetingId: meeting.id,
          });
        }
      });

      addListenerToPlayer(templar0, "meeting", function (meeting) {
        if (voted[meeting.id + ":" + this.id]) return;
        voted[meeting.id + ":" + this.id] = true;

        // templar0 does NOT vote in Templar Meeting
        if (meeting.name == "Village") {
          this.sendToServer("vote", {
            selection: meeting.targets[0],
            meetingId: meeting.id,
          });
        }
      });

      addListenerToRoles(game, ["Mafioso"], "meeting", function (meeting) {
        if (voted[meeting.id + ":" + this.id]) return;
        voted[meeting.id + ":" + this.id] = true;

        if (meeting.name == "Mafia Kill") {
          this.sendToServer("vote", {
            selection: meeting.targets[0],
            meetingId: meeting.id,
          });
        } else {
          this.sendToServer("vote", {
            selection: "*",
            meetingId: meeting.id,
          });
        }
      });

      addListenerToRoles(game, ["Villager"], "meeting", function (meeting) {
        if (voted[meeting.id + ":" + this.id]) return;
        voted[meeting.id + ":" + this.id] = true;

        this.sendToServer("vote", {
          selection: meeting.targets[0],
          meetingId: meeting.id,
        });
      });

      await waitForGameEnd(game);

      // templar0 should have been vegged for not voting
      expect(templar0.alive).to.be.false;
    });
  });
});
