// Requiring Games/core/Player pulls in modules/redis; stub the client so the
// test needs no running Redis (same pattern as userSettingsCosmetics.test.js).
const bluebird = require("bluebird");
const mockRedisClient = { on: () => {}, select: () => {}, existsAsync: async () => false, set: () => {} };
const mockRedis = { createClient: () => mockRedisClient };
bluebird.promisifyAll(mockRedis);
const Module = require("module");
const originalRequire = Module.prototype.require;
Module.prototype.require = function (name) {
  if (name === "redis") return mockRedis;
  return originalRequire.apply(this, arguments);
};

const chai = require("chai");
const should = chai.should();
const constants = require("../data/constants");
const dateOnly = require("../lib/dateOnly");
const { loadUserRouter, loadModRouter } = require("./helpers/loadRouters");

function route(router, method, routePath) {
  const layer = router.stack.find(
    (entry) => entry.route?.path === routePath && entry.route.methods[method]
  );
  if (!layer) throw new Error(`Missing ${method.toUpperCase()} ${routePath}`);
  return layer.route.stack[layer.route.stack.length - 1].handle;
}

function query(value) {
  const chain = {
    select() {
      return chain;
    },
    lean() {
      return Promise.resolve(value);
    },
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    },
  };
  return chain;
}

function response() {
  return {
    statusCode: 200,
    body: undefined,
    setHeader() {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    send(body) {
      this.body = body;
      return this;
    },
    sendStatus(code) {
      this.statusCode = code;
      this.body = code;
      return this;
    },
  };
}

describe("Birthday privacy", function () {
  describe("dateOnly.isBirthdayOn (UTC calendar day)", function () {
    it("is true only on the UTC month/day", function () {
      dateOnly.isBirthdayOn("1999-10-13", new Date("2026-10-13T00:00:00Z")).should.equal(true);
      dateOnly.isBirthdayOn("1999-10-13", new Date("2026-10-13T23:59:59Z")).should.equal(true);
      dateOnly.isBirthdayOn("1999-10-13", new Date("2026-10-12T23:59:59Z")).should.equal(false);
      dateOnly.isBirthdayOn("1999-10-13", new Date("2026-10-14T00:00:00Z")).should.equal(false);
    });
    it("handles missing or invalid birthdays", function () {
      dateOnly.isBirthdayOn(undefined).should.equal(false);
      dateOnly.isBirthdayOn("").should.equal(false);
      dateOnly.isBirthdayOn("garbage").should.equal(false);
    });
    it("accepts legacy UTC-midnight Date values", function () {
      dateOnly.isBirthdayOn(new Date("2000-05-01T00:00:00Z"), new Date("2026-05-01T12:00:00Z")).should.equal(true);
    });
    it("celebrates Feb 29 on Feb 28 in non-leap years only", function () {
      dateOnly.isBirthdayOn("2000-02-29", new Date("2027-02-28T12:00:00Z")).should.equal(true);
      dateOnly.isBirthdayOn("2000-02-29", new Date("2028-02-28T12:00:00Z")).should.equal(false);
      dateOnly.isBirthdayOn("2000-02-29", new Date("2028-02-29T12:00:00Z")).should.equal(true);
    });
  });

  describe("Player.getPlayerInfo", function () {
    it("sends isBirthday and never the birthday date", function () {
      const Player = require("../Games/core/Player");
      const today = new Date().toISOString().slice(0, 10).replace(/^\d{4}/, "1990");
      const fake = {
        id: "p1",
        name: "Alice",
        items: [],
        user: { id: "u1", birthday: today, email: ["a@example.com"], ip: ["1.2.3.4"], fbUid: "x" },
        game: { players: [] },
      };
      const info = Player.prototype.getPlayerInfo.call(fake, { id: "p2" });
      should.not.exist(info.birthday);
      should.not.exist(info.email);
      should.not.exist(info.ip);
      should.not.exist(info.fbUid);
      info.isBirthday.should.equal(true);
      fake.user.birthday = "1990-01-01";
      if (today.slice(5) !== "01-01") {
        Player.prototype.getPlayerInfo.call(fake, { id: "p2" }).isBirthday.should.equal(false);
      }
    });
  });

  describe("GET /api/user/:id/info", function () {
    const full = {
      id: "u1", name: "A", avatar: true, pronouns: "", joined: 1, vanityUrl: "a", isBirthday: true,
      birthday: "1990-10-13", bdayChanged: true, blockedUsers: ["x"], settings: { a: 1 },
      dailyChallenges: [1], itemsOwned: { a: 1 }, goldHearts: "1", points: "9",
      nameChanged: false,
      gamesPlayed: "3", achievements: "[]", groups: [], perms: {}, rank: "0", inGame: "g", csrf: "c",
    };

    function infoHandler({ viewer = "viewer", user = full, loggedIn = true } = {}) {
      const router = loadUserRouter({
        models: {
          User: {
            findOne(filter) {
              if (filter.deleted !== undefined) return query({ id: "u1" });
              return query({ lastActive: 5 });
            },
          },
        },
        routeUtils: { verifyLoggedIn: async () => (loggedIn ? viewer : null) },
        redis: {
          getUserInfo: async () => ({ ...user }),
          getUserStatus: async () => "online",
          inGame: async () => null,
          getUserPermissions: async () => ({ rank: 2, perms: { playGame: true } }),
        },
      });
      return route(router, "get", "/:id/info");
    }

    it("uses an allowlist without private fields", async function () {
      const res = response();
      await infoHandler({ viewer: "u2" })(
        { params: { id: "u1" }, session: { user: { id: "u2" } } },
        res
      );
      res.statusCode.should.equal(200);
      Object.keys(res.body).sort().should.deep.equal(
        ["avatar", "id", "isBirthday", "joined", "lastActive", "name", "pronouns", "status", "vanityUrl"]
      );
      should.not.exist(res.body.birthday);
      should.not.exist(res.body.bdayChanged);
      should.not.exist(res.body.blockedUsers);
      res.body.isBirthday.should.equal(true);
    });

    it("only the owner gets the full record", async function () {
      const res = response();
      await infoHandler({ viewer: "u1" })(
        { params: { id: "u1" }, session: { user: { id: "u1", csrf: "token" } } },
        res
      );
      res.statusCode.should.equal(200);
      res.body.birthday.should.equal("1990-10-13");
      res.body.csrf.should.equal("token");
      res.body.rank.should.equal("2");
    });

    it("requires login", async function () {
      const res = response();
      await infoHandler({ loggedIn: false })(
        { params: { id: "u1" }, session: {} },
        res
      );
      res.statusCode.should.equal(401);
    });
  });

  describe("birthday change limit", function () {
    function postHandler({ current, updateResult = { matchedCount: 1 } } = {}) {
      const updates = [];
      const cacheCalls = [];
      const router = loadUserRouter({
        models: {
          User: {
            findOne() {
              return query(current);
            },
            updateOne(filter, update) {
              updates.push({ filter, update });
              return { exec: async () => updateResult };
            },
          },
        },
        routeUtils: {
          verifyLoggedIn: async () => "user-1",
          verifyPermission: async () => true,
        },
        redis: {
          cacheUserInfo: async (...args) => cacheCalls.push(args),
        },
      });
      return { handler: route(router, "post", "/birthday"), updates, cacheCalls };
    }

    it("rejects a second change when the database says it was already used", async function () {
      const { handler, updates, cacheCalls } = postHandler({ current: { bdayChanged: true } });
      const res = response();
      await handler({ body: { date: "2000-01-02" } }, res);
      res.statusCode.should.equal(409);
      updates.length.should.equal(0);
      cacheCalls.length.should.equal(0);
    });

    it("uses a conditional update and recaches", async function () {
      const { handler, updates, cacheCalls } = postHandler({ current: { bdayChanged: false } });
      const res = response();
      await handler({ body: { date: "2000-01-02" } }, res);
      res.statusCode.should.equal(200);
      updates.should.deep.equal([{
        filter: { id: "user-1", bdayChanged: { $ne: true } },
        update: { $set: { birthday: "2000-01-02", bdayChanged: true } },
      }]);
      cacheCalls.should.deep.equal([["user-1", true]]);
    });

    it("clearing does not reset the limit", async function () {
      const updates = [];
      const cacheCalls = [];
      const router = loadUserRouter({
        models: {
          User: {
            updateOne(filter, update) {
              updates.push({ filter, update });
              return { exec: async () => ({ matchedCount: 1 }) };
            },
          },
        },
        routeUtils: { verifyLoggedIn: async () => "user-1" },
        redis: { cacheUserInfo: async (...args) => cacheCalls.push(args) },
      });
      const res = response();
      await route(router, "delete", "/birthday")({}, res);
      res.statusCode.should.equal(200);
      updates.should.deep.equal([{ filter: { id: "user-1" }, update: { $unset: { birthday: "" } } }]);
      cacheCalls.should.deep.equal([["user-1", true]]);
    });

    it("admin reset route is permission-gated, updates the limit and logs it", async function () {
      const updates = [];
      const cacheCalls = [];
      const actions = [];
      const permissions = [];
      const router = loadModRouter({
        models: {
          User: {
            updateOne(filter, update) {
              updates.push({ filter, update });
              return { exec: async () => ({ matchedCount: 1 }) };
            },
          },
        },
        routeUtils: {
          verifyLoggedIn: async () => "admin-1",
          verifyPermission: async (res, userId, permission) => {
            permissions.push({ userId, permission });
            return true;
          },
          createModAction: async (...args) => actions.push(args),
        },
        redis: { cacheUserInfo: async (...args) => cacheCalls.push(args) },
      });
      const res = response();
      await route(router, "post", "/resetBirthdayLimit")({ body: { userId: "target" } }, res);
      res.statusCode.should.equal(200);
      permissions.should.deep.equal([{ userId: "admin-1", permission: "resetBirthdayLimit" }]);
      updates.should.deep.equal([{
        filter: { id: "target", deleted: false },
        update: { $set: { bdayChanged: false } },
      }]);
      cacheCalls.should.deep.equal([["target", true]]);
      actions.should.deep.equal([["admin-1", "Reset Birthday Limit", ["target"]]]);
    });

    it("Admin has the perm and Owner gets it via '*'", function () {
      constants.allPerms.resetBirthdayLimit.should.equal(true);
      constants.defaultGroups.Admin.perms.should.include("resetBirthdayLimit");
      constants.defaultGroups.Owner.perms.should.equal("*");
    });
  });
});
