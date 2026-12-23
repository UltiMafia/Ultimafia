require("dotenv").config();
const { expect } = require("chai");
const express = require("express");
const shortid = require("shortid");
const db = require("../../../db/db");
const models = require("../../../db/models");
const router = require("../../../routes/bounceMap");
const votesRouter = require("../../../routes/votes");
const gameRouter = require("../../../routes/game");
const routeUtils = require("../../../routes/utils");
const gameLoadBalancer = require("../../../modules/gameLoadBalancer");
const redis = require("../../../modules/redis");
const { maxOwnedBounceMaps } = require("../../../data/constants");
const { resolveSelection } = require("../../../modules/bounceMap");
const { DEFAULT_MAPS, encodeMapCode, decodeMapCode } = require("../../../shared/bounceMaps");
const BounceGame = require("../../../Games/types/Bounce/Game");

describe("Bounce map library", function () {
  this.timeout(10000);
  let server, origin, owner, visitor;
  before(async () => {
    await db.promise;
    [owner, visitor] = await models.User.create([
      { id: shortid.generate(), name: "Map maker" },
      { id: shortid.generate(), name: "Other member" },
    ]);
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      req.session = { user: { id: req.headers["test-user"] } };
      next();
    });
    app.use("/game", gameRouter);
    app.use("/api/votes", votesRouter);
    app.use(router);
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", resolve);
    });
    origin = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (owner) {
      const filter = { $in: [owner._id, visitor._id] };
      await models.BounceMap.deleteMany({ creator: filter });
      await models.BounceMapVote.deleteMany({});
      await models.ForumVote.deleteMany({ voter: { $in: [owner.id, visitor.id] } });
      await models.User.deleteMany({ _id: filter });
    }
  });

  async function request(path, user, body, status = 200) {
    const response = await fetch(origin + path, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", ...(user && { "test-user": user.id }) },
      body: body && JSON.stringify(body),
    });
    const text = await response.text();
    expect(response.status, text.slice(0, 120)).to.equal(status);
    return status === 200 && path !== "/game/host" ? JSON.parse(text) : text;
  }

  it("rejects unauthenticated and malformed submissions without creating records", async () => {
    await request("/create", null, { code: encodeMapCode(DEFAULT_MAPS[0]), listed: true }, 401);
    await request("/list?scope=mine", null, null, 401);
    await request("/create", owner, { code: "BNC1:bad", listed: true }, 422);
    await request("/create", owner, {
      code: JSON.stringify({ ...DEFAULT_MAPS[0], shapes: [{ type: "bad" }] }), listed: true,
    }, 422);
    expect((await request("/list?scope=mine", owner)).maps).to.have.length(0);
  });

  it("votes on bundled and saved maps and exposes ratings on library records", async () => {
    const bundledId = DEFAULT_MAPS[0].id;
    expect(await request("/api/votes", owner, {
      item: bundledId, itemType: "bounceMap", direction: 1,
    })).to.equal(1);
    let ratings = await request(`/ratings?ids=${bundledId}`, visitor);
    expect(ratings[bundledId]).to.include({ voteCount: 1, upVotes: 1, vote: 0 });
    ratings = await request(`/ratings?ids=${bundledId}`, owner);
    expect(ratings[bundledId]).to.include({ voteCount: 1, upVotes: 1, vote: 1 });

    const created = await request("/create", owner, {
      code: encodeMapCode(DEFAULT_MAPS[0]), listed: true,
    });
    expect(await request("/api/votes", visitor, {
      item: created.id, itemType: "bounceMap", direction: -1,
    })).to.equal(-1);
    const list = await request(`/list?q=${created.id}`, visitor);
    expect(list.maps[0]).to.include({ id: created.id, voteCount: -1, vote: -1 });
    const detail = await request(`/${created.id}`, visitor);
    expect(detail).to.include({ voteCount: -1, vote: -1 });
    await request("/api/votes", owner, {
      item: "not-a-map", itemType: "bounceMap", direction: 1,
    }, 404);
    await request("/delete", owner, { id: created.id, revision: created.revision });
    await models.BounceMapVote.deleteMany({ id: { $in: [bundledId, created.id] } });
    await models.ForumVote.deleteMany({ voter: { $in: [owner.id, visitor.id] } });
  });

  it("creates private maps, checks the owner, publishes, copies, hosts and deletes by revision", async () => {
    const source = { ...DEFAULT_MAPS[2], name: "Spring [A+B]", author: "Another player" };
    const body = { code: encodeMapCode(source), listed: false };
    const created = await request("/create", owner, body);
    const { id, revision } = created;
    expect(revision).to.equal(1);
    expect(created.creator.id).to.equal(owner.id);
    expect(decodeMapCode(created.code).map.author).to.equal(owner.name);
    expect((await request("/list?scope=mine", owner)).maps[0].id).to.equal(id);
    expect((await request("/list?scope=mine", visitor)).maps).to.have.length(0);
    await request(`/${id}`, visitor, null, 404);
    await request(`/${id}`, null, null, 404);
    expect((await resolveSelection({ mapId: id, mapCode: body.code }, visitor.id)).ok).to.equal(false);
    expect((await resolveSelection({ mapId: id }, owner.id)).ok).to.equal(true);
    const edit = { ...body, id, revision, listed: true };
    await request("/create", visitor, edit, 403);
    await request("/delete", visitor, { id, revision }, 403);
    const update = await request("/create", owner, edit);
    expect(update.revision).to.equal(2);
    expect((await resolveSelection({ mapId: id, revision }, visitor.id)).error).to.include("changed");
    await request("/create", owner, edit, 409);
    await request("/delete", owner, { id, revision }, 409);
    const search = await request("/list?q=" + encodeURIComponent("[A+B]"), visitor);
    expect(search.maps.map((entry) => entry.id)).to.include(id);
    expect((await request(`/${id}`, null)).creator.name).to.equal(owner.name);
    const copy = await request("/create", visitor, { code: update.code, listed: false });
    expect(copy.id).not.to.equal(id);
    expect(copy.creator.id).to.equal(visitor.id);

    const selection = await resolveSelection({ mapId: id, mapCode: "ignored" }, visitor.id);
    expect(selection.map.author).to.equal(owner.name);
    const game = new BounceGame({
      id: shortid.generate(), hostId: visitor.id, isTest: true,
      settings: { setup: { total: 2 }, stateLengths: {},
        mapId: selection.mapId, mapCode: selection.mapCode },
    });
    const messages = [];
    const host = { id: "seat", user: { id: visitor.id }, send: (...args) => messages.push(args) };
    game.players[host.id] = host;
    game.broadcastOptions = game.sendAlert = game.broadcast = () => {};
    await game.setLobbyMap({ ...host, user: { id: owner.id } }, { mapId: copy.id });
    expect(messages.at(-1)[0]).to.equal("bounceMapError");
    expect(game.mapId).to.equal(id);
    await game.setLobbyMap(host, { mapId: copy.id });
    expect(game.mapId).to.equal(copy.id);
    expect(game.activeMap.author).to.equal(visitor.name);
    expect(game.getOptionsPayload().gameTypeOptions).not.to.have.property("mapCode");
    await game.setLobbyMap(host, { mapId: id, revision });
    expect(messages.at(-1)[1]).to.include("changed");
    expect(game.mapId).to.equal(copy.id);
    const obsolete = game.setLobbyMap(host, { mapId: id });
    await game.setLobbyMap(host, { mapId: DEFAULT_MAPS[0].id });
    await obsolete;
    expect(game.mapId).to.equal(DEFAULT_MAPS[0].id);
    const staleConnection = game.setLobbyMap(host, { mapId: id });
    host.socket = {};
    await staleConnection;
    expect(game.mapId).to.equal(DEFAULT_MAPS[0].id);
    const lostHost = game.setLobbyMap(host, { mapId: id });
    game.hostId = owner.id;
    await lostHost;
    expect(messages.at(-1)[1]).to.include("host changed");
    expect(game.mapId).to.equal(DEFAULT_MAPS[0].id);
    game.hostId = visitor.id;
    await game.setLobbyMap(host, { mapId: copy.id, revision: copy.revision });
    const pending = game.setLobbyMap(host, { mapId: id });
    game.started = true;
    await pending;
    expect(game.mapId).to.equal(copy.id);
    await request("/delete", owner, { id, revision: 2 });
    await request(`/${id}`, owner, null, 404);
    expect(decodeMapCode(selection.mapCode).map.name).to.equal(source.name);
    expect(game.resolveConfiguredMap().name).to.equal(source.name);
    expect(game.getGameTypeOptions().mapCode).to.equal(copy.code);
  });

  it("hosts only the previewed revision, hides map codes in public metadata and rehosts the played layout", async () => {
    const setup = await models.Setup.create({
      id: shortid.generate(), name: "Test Bounce", gameType: "Bounce", total: 2,
      roles: JSON.stringify([{ "Bouncer:": 2 }]),
    });
    const oldId = shortid.generate();
    const liveId = shortid.generate();
    const original = {
      createGame: gameLoadBalancer.createGame, notifyRehost: gameLoadBalancer.notifyRehost,
      verifyPermission: routeUtils.verifyPermission,
    };
    const created = [];
    // Only replace the game worker boundary; exercise the actual hosting
    // handler, library lookup, MongoDB record and Redis rehost settings.
    routeUtils.verifyPermission = async (_, permission) => ["playGame", "noCooldowns"].includes(permission);
    gameLoadBalancer.notifyRehost = async () => {};
    gameLoadBalancer.createGame = async (hostId, type, settings) => {
      created.push({ hostId, type, settings });
      return liveId;
    };
    const host = (user, selection, status) => request("/game/host", user, {
      userId: user.id, setup: setup.id, lobby: "Games", gameType: "Bounce",
      mode: "Arrows", private: true, ...selection,
    }, status);
    try {
      const entry = await request("/create", owner, { code: encodeMapCode(DEFAULT_MAPS[2]), listed: false });
      const selected = { mapId: entry.id, mapRevision: entry.revision };
      await host(visitor, selected, 400);
      await host(owner, { ...selected, mapRevision: 0 }, 400);
      await host(owner, { mapId: "custom", mapCode: "BNC1:bad" }, 400);
      expect(created).to.have.length(0);
      expect(await host(owner, selected)).to.equal(liveId);
      expect(created[0].settings.mapCode).to.equal(entry.code);
      const game = new BounceGame({ id: liveId, isTest: true, ...created[0] });
      const options = game.getGameTypeOptions();
      await redis.createGame(liveId, {
        type: "Bounce", port: 3010, status: "Open", hostId: owner.id, lobby: "Games",
        settings: { setup: setup.id, private: true, gameTypeOptions: options },
      });
      const live = await request(`/game/${liveId}/info`);
      expect(live.settings.gameTypeOptions).not.to.have.property("mapCode");
      expect(live.settings.gameTypeOptions.mapName).to.equal(entry.name);
      await Promise.all([
        redis.setGameSetup(liveId, "changed"),
        redis.setGameTypeOptions(liveId, { ...options, mode: "Grapple" }),
      ]);
      const settings = (await redis.getGameInfo(liveId, true)).settings;
      expect(settings.setup).to.equal("changed");
      expect(settings.gameTypeOptions.mode).to.equal("Grapple");

      await models.Game.create({
        id: oldId, type: "Bounce", setup: setup._id, lobby: "Games", private: true,
        players: ["one", "two"], users: [owner._id, visitor._id], endTime: Date.now(),
        gameTypeOptions: JSON.stringify(options),
      });
      await request("/delete", owner, { id: entry.id, revision: entry.revision });
      const info = await request(`/game/${oldId}/info`);
      expect(info.settings.gameTypeOptions).not.to.have.property("mapCode");
      const rows = await request("/game/list?list=finished&lobby=Games&page=1");
      const row = rows.find((game) => game.id === oldId);
      expect(row).to.exist;
      expect(JSON.stringify(row)).not.to.contain("BNC1:");
      await request(`/game/${oldId}/review/data`, null, null, 404);
      const review = await request(`/game/${oldId}/review/data`, visitor);
      expect(JSON.parse(review.gameTypeOptions).mapCode).to.equal(entry.code);
      await host(visitor, { rehost: oldId, mapId: "classic-chaz" });
      expect(created).to.have.length(2);
      expect(created[1].settings.mapId).to.equal("custom");
      expect(created[1].settings.mapCode).to.equal(entry.code);
    } finally {
      gameLoadBalancer.createGame = original.createGame;
      gameLoadBalancer.notifyRehost = original.notifyRehost;
      routeUtils.verifyPermission = original.verifyPermission;
      await redis.client.delAsync(`rehost:${oldId}`);
      await redis.deleteGame(liveId);
      await models.Game.deleteOne({ id: oldId });
      await models.Setup.deleteOne({ _id: setup._id });
    }
  });

  it("paginates, enforces the last account slot concurrently and reuses deleted slots", async () => {
    const code = encodeMapCode(DEFAULT_MAPS[0]);
    await models.BounceMap.deleteMany({ creator: owner._id });
    await models.BounceMap.insertMany(Array.from({ length: maxOwnedBounceMaps - 1 }, (_, slot) => ({
      id: `map-${shortid.generate()}`, creator: owner._id, slot, code,
      name: `Map ${slot}`, updated: slot + 1,
    })));
    const mine = await request("/list?scope=mine&page=2", owner);
    expect(mine.maps).to.have.length(7);
    expect(mine.pages).to.equal(Math.ceil((maxOwnedBounceMaps - 1) / 7));
    expect(mine.maps[0].name).to.equal(`Map ${maxOwnedBounceMaps - 9}`);
    const create = () => fetch(`${origin}/create`, {
      method: "POST", headers: { "test-user": owner.id, "Content-Type": "application/json" },
      body: JSON.stringify({ code, listed: false }),
    });
    const responses = await Promise.all([create(), create(), create()]);
    expect(responses.map((response) => response.status).sort()).to.deep.equal([200, 409, 409]);
    const saved = await responses.find((response) => response.ok).json();
    expect((await request("/list?scope=mine", owner)).total).to.equal(maxOwnedBounceMaps);
    await request("/delete", owner, { id: saved.id, revision: saved.revision });
    await request("/create", owner, { code, listed: false });
    expect((await request("/list?scope=mine", owner)).total).to.equal(maxOwnedBounceMaps);
  });
});
