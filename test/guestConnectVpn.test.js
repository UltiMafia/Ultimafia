const { expect } = require("chai");
const constants = require("../data/constants");
const { loadModule } = require("./helpers/vmModuleLoader");

function loadConnectHandler(
  policy,
  {
    account,
    game,
    currentGameId = null,
    blockedWithAnyone = true,
    preparedFingerprint = null,
  } = {}
) {
  const handlers = {};
  const router = {
    get(path, ...stack) {
      handlers[`GET ${path}`] = stack[stack.length - 1];
    },
    post(path, ...stack) {
      handlers[`POST ${path}`] = stack[stack.length - 1];
    },
    delete(path, ...stack) {
      handlers[`DELETE ${path}`] = stack[stack.length - 1];
    },
  };
  const state = { reachedBlocks: false, evidence: [] };
  const deps = {
    express: { Router: () => router },
    "../data/constants": constants,
    "./utils": {
      async verifyLoggedIn() {
        return account.id;
      },
      getIP(req) {
        return req.clientIp || "";
      },
      async verifyPermission() {
        return true;
      },
    },
    "../modules/redis": {
      async getGameConnectionInfo() {
        return game;
      },
      async inGame() {
        return currentGameId;
      },
    },
    "../modules/logging": () => ({ error() {}, warn() {}, info() {} }),
    "../modules/blocks": {
      async gameBlockedWithAny() {
        state.reachedBlocks = true;
        return blockedWithAnyone;
      },
    },
    "../modules/guestPolicy": policy,
    "../modules/blockedIpRange": { isBlockedIP: () => false },
    "../modules/fingerprintBan": { normalizeFingerprint: (v) => v },
    "../modules/fingerprintRecords": {
      prepareFingerprint: () => preparedFingerprint,
    },
    "../modules/userEvidence": {
      async recordUserEvidence(userId, options) {
        state.evidence.push({ userId, options });
      },
    },
    "../db/models": {
      User: {
        findOne() {
          return {
            select() {
              return {
                async lean() {
                  return account;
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
    "../lib/errors": {
      notFound(res, msg) {
        res.status(404).send(msg);
      },
      unauthorized(res, msg) {
        res.status(401).send(msg);
      },
      forbidden(res, msg) {
        res.status(403).send(msg);
      },
      serverError(res, msg) {
        res.status(500).send(msg);
      },
    },
  };
  // routes/game.js imports more modules than the connect path touches; the VM
  // loader stubs anything not listed and only throws if it is used.
  loadModule("routes/game.js", deps);
  return { handler: handlers["GET /:id/connect"], state };
}

function makePolicy(classify) {
  return loadModule("modules/guestPolicy.js", {
    "../data/constants": constants,
    "./siteSettings": { guestSignupsEnabled: async () => true },
    "./ipReputation": { classify },
  });
}

function makeRes() {
  return {
    statusCode: 200,
    body: undefined,
    headers: {},
    headersSent: false,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    send(body) {
      this.body = body;
      this.headersSent = true;
      return this;
    },
  };
}

function makeReq(clientIp) {
  return {
    params: { id: "game-1" },
    query: {},
    session: { user: { id: "user-1" } },
    headers: {},
    clientIp,
  };
}

const guestAccount = { id: "user-1", guest: true, guestGamesPlayed: 0 };
const openGame = { lobby: "Main", settings: {} };

describe("Guest connect VPN gate", function () {
  it("refuses VPN/hosting guests, allows clean ones, and fails closed when data is unavailable", async function () {
    let mode = "local";
    const policy = makePolicy(async (ip) => {
      if (mode === "unavailable") return { source: "unavailable", isVpnOrHosting: false };
      return { source: "local", isVpnOrHosting: ip === "138.199.52.194" };
    });
    const { handler } = loadConnectHandler(policy, { account: guestAccount, game: openGame });

    const vpnRes = makeRes();
    await handler(makeReq("138.199.52.194"), vpnRes);
    expect(vpnRes.statusCode).to.equal(403);
    expect(vpnRes.body).to.match(/VPN or proxy/);

    const cleanRes = makeRes();
    await handler(makeReq("209.6.96.65"), cleanRes);
    expect(cleanRes.body).to.match(/block between/i);

    mode = "unavailable";
    const unavailableRes = makeRes();
    await handler(makeReq("209.6.96.65"), unavailableRes);
    expect(unavailableRes.statusCode).to.equal(403);
    expect(unavailableRes.body).to.match(/temporarily unavailable/);
  });

  it("fails closed for unknown IPs", async function () {
    const policy = makePolicy(async () => null);
    const { handler } = loadConnectHandler(policy, { account: guestAccount, game: openGame });
    const res = makeRes();
    await handler(makeReq(""), res);
    expect(res.statusCode).to.equal(403);
    expect(res.body).to.match(/temporarily unavailable/);
  });

  it("still refuses a VPN guest who is already in the game", async function () {
    const policy = makePolicy(async (ip) => ({
      source: "local",
      isVpnOrHosting: ip === "138.199.52.194",
    }));
    const vpnGame = loadConnectHandler(policy, {
      account: guestAccount,
      game: openGame,
      currentGameId: "game-1",
    });
    const vpnRes = makeRes();
    await vpnGame.handler(makeReq("138.199.52.194"), vpnRes);
    expect(vpnRes.statusCode).to.equal(403);
    expect(vpnRes.body).to.match(/VPN or proxy/);
  });

  it("blocks competitive games and the 20-game limit for guests on a new join", async function () {
    const policy = makePolicy(async () => ({ source: "local", isVpnOrHosting: false }));

    const competitive = loadConnectHandler(policy, {
      account: guestAccount,
      game: { lobby: "Competitive", settings: { competitive: true } },
    });
    const compRes = makeRes();
    await competitive.handler(makeReq("209.6.96.65"), compRes);
    expect(compRes.statusCode).to.equal(403);
    expect(compRes.body).to.match(/Competitive games require an account/);

    const atLimit = loadConnectHandler(policy, {
      account: { id: "user-1", guest: true, guestGamesPlayed: 20 },
      game: openGame,
    });
    const limitRes = makeRes();
    await atLimit.handler(makeReq("209.6.96.65"), limitRes);
    expect(limitRes.statusCode).to.equal(403);
    expect(limitRes.body).to.match(/20 games/);
  });

  it("lets guests spectate a competitive game and skips the seat limit for spectating", async function () {
    const policy = makePolicy(async (ip) => ({
      source: "local",
      isVpnOrHosting: ip === "138.199.52.194",
    }));

    const competitiveSpectator = loadConnectHandler(policy, {
      account: guestAccount,
      game: { lobby: "Competitive", settings: { competitive: true, spectating: true } },
    });
    const competitiveReq = makeReq("209.6.96.65");
    competitiveReq.query = { spectate: "true" };
    const competitiveRes = makeRes();
    await competitiveSpectator.handler(competitiveReq, competitiveRes);
    expect(competitiveRes.statusCode).to.equal(403);
    expect(competitiveRes.body).to.match(/block between/i);
    expect(competitiveRes.body).to.not.match(/Competitive games require an account/);

    const limitedSpectator = loadConnectHandler(policy, {
      account: { id: "user-1", guest: true, guestGamesPlayed: 20 },
      game: openGame,
    });
    const limitedReq = makeReq("209.6.96.65");
    limitedReq.query = { spectate: "true" };
    const limitedRes = makeRes();
    await limitedSpectator.handler(limitedReq, limitedRes);
    expect(limitedRes.statusCode).to.equal(403);
    expect(limitedRes.body).to.match(/block between/i);
    expect(limitedRes.body).to.not.match(/20 games/);

    const vpnSpectator = loadConnectHandler(policy, {
      account: guestAccount,
      game: openGame,
    });
    const vpnReq = makeReq("138.199.52.194");
    vpnReq.query = { spectate: "true" };
    const vpnRes = makeRes();
    await vpnSpectator.handler(vpnReq, vpnRes);
    expect(vpnRes.statusCode).to.equal(403);
    expect(vpnRes.body).to.match(/VPN or proxy/);
  });

  it("refuses guests when the join supplies no valid fingerprint", async function () {
    const policy = makePolicy(async () => ({
      source: "local",
      isVpnOrHosting: false,
    }));
    const missing = loadConnectHandler(policy, {
      account: guestAccount,
      game: openGame,
      blockedWithAnyone: false,
    });
    const missingRes = makeRes();
    await missing.handler(makeReq("209.6.96.65"), missingRes);
    expect(missingRes.statusCode).to.equal(400);
    expect(missingRes.body).to.match(/Could not verify this device/);
    expect(missing.state.evidence).to.have.length(1);
    expect(missing.state.evidence[0].options.outcome).to.equal("blocked-fingerprint");
    expect(missing.state.evidence[0].options.checks.fingerprint).to.equal("absent");

    const invalid = loadConnectHandler(policy, {
      account: guestAccount,
      game: openGame,
      blockedWithAnyone: false,
    });
    const invalidReq = makeReq("209.6.96.65");
    invalidReq.query = { fingerprint: "not-json" };
    const invalidRes = makeRes();
    await invalid.handler(invalidReq, invalidRes);
    expect(invalidRes.statusCode).to.equal(400);
    expect(invalid.state.evidence[0].options.checks.fingerprint).to.equal("invalid");
  });

  it("does not apply the guest gate to real accounts", async function () {
    const policy = makePolicy(async () => ({ source: "local", isVpnOrHosting: true }));
    const { handler, state } = loadConnectHandler(policy, {
      account: { id: "user-1", guest: false, guestGamesPlayed: 0 },
      game: openGame,
    });
    const res = makeRes();
    await handler(makeReq("138.199.52.194"), res);
    expect(state.reachedBlocks).to.equal(true);
    expect(res.body).to.match(/block between/i);
  });
});
