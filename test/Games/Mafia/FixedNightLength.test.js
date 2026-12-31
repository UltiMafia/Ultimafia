const dotenv = require("dotenv").config();
const chai = require("chai");
const should = chai.should();
const db = require("../../../db/db");
const redis = require("../../../modules/redis");
const shortid = require("shortid");
const Game = require("../../../Games/types/Mafia/Game");
const User = require("../../../Games/core/User");
const Socket = require("../../../lib/sockets").TestSocket;

function makeUser() {
  return new User({
    id: shortid.generate(),
    socket: new Socket(),
    name: shortid.generate(),
    settings: {},
    isTest: true,
  });
}

function voteNoOne(socket) {
  const voted = new Set();
  socket.onClientEvent("meeting", function (meeting) {
    if (!meeting.voting || voted.has(meeting.id)) return;
    if ((meeting.targets || []).indexOf("*") == -1) return;
    voted.add(meeting.id);
    setTimeout(() => {
      this.sendToServer("vote", { selection: "*", meetingId: meeting.id });
    }, 0);
  });
}

async function makeGame(setup) {
  const users = [];
  for (let i = 0; i < setup.total; i++) users.push(makeUser());

  const game = new Game({
    id: shortid.generate(),
    hostId: users[0].id,
    settings: {
      setup: setup,
      stateLengths: { Day: 600000, Night: 300000 },
      pregameCountdownLength: 0,
    },
    isTest: true,
  });

  const timers = {};
  let state;
  users[0].socket.onClientEvent("state", (info) => (state = info.name));
  users[0].socket.onClientEvent("timerInfo", (info) => {
    if (info.name == "main" && !(state in timers)) timers[state] = info.delay;
  });

  await game.init();
  for (let user of users) voteNoOne(user.socket);
  for (let user of users) await game.userJoin(user);
  return { game, timers };
}

function waitFor(check, timeout) {
  timeout = timeout || 8000;
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const interval = setInterval(() => {
      if (check()) {
        clearInterval(interval);
        resolve();
      } else if (Date.now() - start > timeout) {
        clearInterval(interval);
        reject(new Error("timed out"));
      }
    }, 20);
  });
}

function stop(game) {
  game.finished = true;
  if (typeof game.clearTimers == "function") game.clearTimers();
}

describe("Fixed Night Length", function () {
  this.timeout(20000);

  before(async function () {
    await db.promise;
  });

  beforeEach(async function () {
    await redis.client.flushdbAsync();
  });

  it("times the night by the setting and keeps the hosted day length", async function () {
    const { game, timers } = await makeGame({
      total: 3,
      roles: [{ Villager: 2, Mafioso: 1 }],
      gameSettings: { "Fixed Night Length": 2 },
    });

    try {
      await waitFor(() => "Night 2" in timers);
      timers["Night 1"].should.equal(120000);
      timers["Day 1"].should.equal(600000);
      timers["Night 2"].should.equal(120000);
    } finally {
      stop(game);
    }
  });
});
