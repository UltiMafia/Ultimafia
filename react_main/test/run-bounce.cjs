// Exercise the built site, router, editor, playtest and host form together.
// All requests stay in Playwright. No account, server or stored maps are used.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { DEFAULT_MAPS, decodeMapCode, encodeMapCode } = require("../../shared/bounceMaps");
const { BounceWorld } = require("../../shared/bouncePhysics");

const build = path.resolve(process.argv[2] || path.join(__dirname, "../build"));
const origin = "http://localhost:3001";
const creator = { id: "map-maker", name: "MapMaker" };
const setup = {
  id: "bounce-setup", name: "Bounce practice", gameType: "Bounce", total: 2, count: { Town: 2 },
  roles: [{ "Bouncer:": 2 }], startState: "Match", closed: false, gameSettings: {}, creator,
};
const players = [
  { id: "one", userId: creator.id, name: creator.name },
  { id: "two", userId: "other", name: "AnotherLongUsername" },
];
function phase(id, name, extraInfo = {}) {
  return {
    id, name, extraInfo, roles: {}, dead: {}, exorcised: {}, alerts: [], obituaries: {}, stateEvents: [],
    selTab: "room", meetings: { room: {
      id: "room", name, messages: [], amMember: true, canTalk: true, speech: true,
      members: players.map(({ id }) => ({ id })), votes: {}, voteRecord: [],
    } },
  };
}
const responses = {
  "/api/user/info": {
    ...creator, settings: {}, perms: { vote: true, hostGame: true, createSetup: true },
    itemsOwned: {}, groups: [], blockedUsers: [], friends: [], customEmotes: [],
  },
  "/api/roles/all": { Bounce: [{ name: "Bouncer", alignment: "Town", tags: [] }] },
  "/api/roles/raw": { Bounce: { Bouncer: { name: "Bouncer", alignment: "Town", description: [] } } },
  "/api/roles/modifiers": { Bounce: [] },
  "/api/roles/gamesettings": { Bounce: [] },
  "/api/roles/roletags": { Bounce: {} },
  "/api/roles/descriptions": { Bounce: [] },
  "/api/achievements": { Bounce: {} },
  "/api/items": { Bounce: {} },
  "/api/stocks/config": { creatorFeePct: 5, systemFeePct: 3 },
  "/api/game/openCounts": { counts: {}, hasOpen: false },
  "/api/game/list": [],
  "/api/game/fixture/info": { type: "Bounce", status: "Open", hostId: creator.id, settings: { setup } },
  "/api/user/online": {},
  "/api/setup/search": { setups: [{ ...setup, roles: JSON.stringify(setup.roles) }], pages: 1 },
  "/api/setup/bounce-setup": setup,
  "/api/setup/featuredSetup": setup,
  "/api/notifs": [],
  "/api/notifs/unreadCount": { count: 0, nextRestart: null },
  "/api/family/user/family": { family: null },
  "/api/mod/announcements": [],
  "/api/chat/dmAccess": { allowed: true, unread: 0 },
  "/api/site/push-config": { enabled: false },
};

async function run(browser) {
  const page = await browser.newPage({
    hasTouch: true, viewport: { width: 390, height: 844 }, serviceWorkers: "block",
    permissions: ["clipboard-read", "clipboard-write"],
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
      errors.push(message.text());
    }
  });
  await page.addInitScript(({ setup, players, lobby }) => {
    localStorage.setItem("cookieConsent", "rejected");
    localStorage.setItem("gameType", "Mafia");
    window.connections = [];
    window.WebSocket = class extends EventTarget {
      readyState = 0;
      sent = [];
      constructor(url) {
        super();
        if (!url.includes("3010")) return;
        window.connections.push(this);
        window.game = this;
        setTimeout(() => {
          if (this.readyState !== 0) return;
          this.readyState = 1;
          this.dispatchEvent(new Event("open"));
          this.receive("connected");
        }, 0);
      }
      receive(name, data) {
        const type = typeof data;
        const wire = data === undefined ? name : `${name}:${type}:${type === "object" ? JSON.stringify(data) : data}`;
        this.dispatchEvent(new MessageEvent("message", { data: wire }));
      }
      send(wire) {
        if (wire === "p") return setTimeout(() => this.receive("p"), 8000);
        if (wire.startsWith("auth:")) return setTimeout(() => this.receive("authSuccess"), 0);
        if (wire.startsWith("join:")) {
          setTimeout(() => {
            this.receive("self", "one");
            this.receive("players", Object.fromEntries(players.map(p => [p.id, p])));
            this.receive("options", { ranked: false, gameTypeOptions: { mode: "Arrows" } });
            if (window.connections.length === 1) this.receive("history", { "-1": lobby });
            this.receive("setup", setup);
            this.receive("spectators", {});
            this.receive("isSpectator", false);
            this.receive("loaded");
            this.joined = true;
          }, 0);
        }
        if (wire.startsWith("bounce")) {
          const [name, rest] = wire.split(/:(.*)/s);
          if (rest === undefined) return;
          const [type, raw] = rest.split(/:(.*)/s);
          if (raw === undefined) return;
          let data = raw;
          if (type === "object") data = JSON.parse(raw);
          else if (type === "number") data = Number(raw);
          else if (type === "boolean") data = raw !== "false";
          this.sent.push({ name, data });
        }
      }
      close() {
        this.readyState = 3;
        this.dispatchEvent(new Event("close"));
      }
    };
    // Observe the real playtest render loop, including the native cooldown.
    window.meter = [];
    const paint = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (this.canvas.classList.contains("bounce-canvas") && /^(Draw |Arrow ready|Ready in|.+ wins round |.+ wins!|Round \d+ draw|Match complete)/.test(text)) {
        window.meter.push(text);
      }
      return paint.call(this, text, ...args);
    };
  }, { setup, players, lobby: phase(-1, "Pregame") });

  const maps = new Map();
  const writes = [];
  let connects = 0;
  let deferred;
  function defer(pathname) {
    const received = Promise.withResolvers();
    const response = Promise.withResolvers();
    deferred = { pathname, received, response };
    return { received: received.promise, respond: response.resolve };
  }
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const p = url.pathname;
    if (url.origin !== origin) return route.abort();
    if (!p.startsWith("/api/")) {
      const file = path.resolve(build, request.isNavigationRequest() ? "index.html" : "." + decodeURIComponent(p));
      if (!file.startsWith(build + path.sep)) return route.abort();
      return route.fulfill({ path: file });
    }
    if (p === "/api/user/online") return route.fulfill({ json: responses[p] });
    const body = request.postDataJSON();
    if (request.method() === "POST") writes.push({ p, body });
    if (deferred?.pathname === p) {
      const { received, response } = deferred;
      deferred = null;
      received.resolve();
      return route.fulfill(await response.promise);
    }
    if (p === "/api/bounceMap/create") {
      const entry = { ...body, id: body.id || `map-${maps.size}`, revision: (body.revision || 0) + 1, creator };
      maps.set(entry.id, entry);
      return route.fulfill({ json: entry });
    }
    if (p === "/api/bounceMap/delete") {
      maps.delete(body.id);
      return route.fulfill({ json: { id: body.id } });
    }
    if (p === "/api/bounceMap/ratings") {
      return route.fulfill({ json: {} });
    }
    if (p === "/api/bounceMap/list") {
      const query = url.searchParams.get("q");
      const rows = [...maps.values()].filter((row) =>
        (row.listed || url.searchParams.get("scope") === "mine") && decodeMapCode(row.code).map.name.includes(query));
      return route.fulfill({ json: { maps: rows, total: rows.length, page: 1, pages: 1, limit: 100 } });
    }
    if (p.startsWith("/api/bounceMap/map-")) {
      const entry = maps.get(p.split("/").at(-1));
      return route.fulfill(entry ? { json: entry } : { status: 404, body: "Map unavailable." });
    }
    if (p === "/api/game/host") {
      if (body.mapRevision !== 3) return route.fulfill({ status: 400, body: "Choose the updated map." });
      responses["/api/user/info"].inGame = "fixture";
      return route.fulfill({ body: "fixture" });
    }
    if (p === "/api/game/fixture/connect") {
      return route.fulfill({ json: { type: "Bounce", port: 3010, hostId: creator.id, token: String(++connects) } });
    }
    if (request.method() === "GET" && Object.hasOwn(responses, p)) return route.fulfill({ json: responses[p] });
    errors.push(`${request.method()} ${p}`);
    return route.abort();
  });

  const button = (name, parent = page) => parent.getByRole("button", { name, exact: true });
  const tab = (name) => page.getByRole("tab", { name, exact: true }).click();
  const dialog = (name) => page.getByRole("dialog", { name, exact: true });
  const input = (name) => page.getByRole("textbox", { name, exact: true });
  const choose = async (label, name) => {
    await page.getByRole("combobox", { name: new RegExp("^" + label) }).click();
    await page.getByRole("option", { name, exact: true }).click();
    // The fading menu still intercepts physical touches after its listbox
    // has disappeared from the accessibility tree.
    await page.locator(".MuiMenu-root:visible").waitFor({ state: "hidden" });
  };
  const clickLink = (name) => page.getByRole("link", { name, exact: true }).click();
  const open = async (path) => {
    await page.goto(origin + path, { waitUntil: "domcontentloaded" });
    await page.locator(".bounce-map-page").waitFor();
  };
  const editor = page.locator(".bounce-editor");
  const save = () => button("Save and share", editor).click();
  const showFiles = () => button("Open", editor).click();
  const name = "Switchback [A+B]";
  const nameInput = input("Map name");
  const mapRow = page.locator(".bounce-map-row").filter({ hasText: name });
  const draft = "bounce_draft_v2:map-maker:new";
  await open("/play/bounceMaps");
  await tab("Yours");
  await page.getByText("You haven’t saved any maps yet.").waitFor();
  await clickLink("Create map");
  await nameInput.fill(name);
  await button("+ Polygon").click();
  const corner = page.getByRole("spinbutton", { name: "Corner 2 Y" });
  await corner.fill("60");
  await corner.press("Enter");
  await page.getByText(/make the polygon convex/).waitFor();
  assert.equal(await button("Test map").isDisabled(), true);
  await button("Undo").click();
  await button("Split corner 2").click();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.map.shapes[1]?.points.length === 4, draft);
  await page.reload();
  await button("Restore draft", dialog("Restore draft?")).click();
  assert.equal(await nameInput.inputValue(), name);
  await choose("Zoom", "300%");
  const viewport = editor.locator(".bounce-editor-viewport");
  const before = await viewport.evaluate(el => el.scrollLeft);
  const bounds = await viewport.boundingBox();
  const session = await page.context().newCDPSession(page);
  const touch = (type, x) => session.send("Input.dispatchTouchEvent", {
    type, touchPoints: x == null ? [] : [{ x: bounds.x + x, y: bounds.y + 35, id: 1 }],
  });
  await touch("touchStart", 250);
  await touch("touchMove", 110);
  await touch("touchEnd");
  await page.waitForFunction(left => document.querySelector(".bounce-editor-viewport").scrollLeft > left + 60, before);
  await choose("Zoom", "Fit");
  await button("Test map").click();
  await choose("Mode", "Arrows");
  await page.waitForFunction(() => window.meter.at(-1) === "Arrow ready");
  await page.keyboard.down("z");
  await page.waitForFunction(() => window.meter.at(-1)?.startsWith("Draw "));
  await page.keyboard.up("z");
  await page.waitForFunction(() => window.meter.at(-1)?.startsWith("Ready in"));
  await button("Pause").click();
  await button("Resume").waitFor();
  const stopped = await page.evaluate(() => window.meter.length);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(() => window.meter.length), stopped);
  await button("Back to editor").click();
  assert.equal(await nameInput.inputValue(), name);

  await save();
  await tab("Map code");
  const code = await input("Shareable map code").inputValue();
  assert.equal(decodeMapCode(code).map.shapes[1].points.length, 4);
  await button("Copy code").click();
  await page.getByText("Map code copied.").waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), code);
  await tab("Browser");
  await button("Save to browser").click();
  await page.getByText("Map saved in this browser.").waitFor();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), draft), null);
  await showFiles();
  await tab("Map code");
  await input("Import map code").fill("BNC1:bad");
  await page.getByText("Could not read map code.").waitFor();
  assert.equal(await button("Import").isDisabled(), true);
  await input("Import map code").fill(encodeMapCode(DEFAULT_MAPS[1]));
  await button("Import").click();
  await button("Cancel", dialog("Replace the current map?")).click();
  await button("Import").click();
  await button("Replace", dialog("Replace the current map?")).click();
  assert.equal(await nameInput.inputValue(), DEFAULT_MAPS[1].name);
  await button("Undo").click();
  assert.equal(await nameInput.inputValue(), name);

  // Legacy browser saves contain map objects rather than codes.
  const legacy = { ...DEFAULT_MAPS[2] };
  delete legacy.templateId;
  legacy.shapes = legacy.shapes.map(({ nativeIndex, ...shape }) => shape);
  await page.evaluate(map => localStorage.setItem("bounce_saved_maps_v1", JSON.stringify([map])), legacy);
  await showFiles();
  await tab("Browser");
  await choose("Saved maps", `${legacy.name} by ${legacy.author}`);
  await button("Load map").click();
  await button("Replace", dialog("Replace the current map?")).click();
  assert.equal(await nameInput.inputValue(), legacy.name);
  await button("Undo").click();
  assert.equal(writes.length, 0);
  console.log("Editor, touch panning, draft recovery, playtest, sharing and browser saves passed.");

  const firstSave = defer("/api/bounceMap/create");
  await save();
  await button("Save to account").click();
  await firstSave.received;
  assert.equal(await button("Saving…").isDisabled(), true);
  assert.equal(await button("Cancel", dialog("Save and share")).isDisabled(), true);
  assert.equal(await nameInput.isDisabled(), true);
  await page.keyboard.press("Escape");
  assert.equal(await dialog("Save and share").isVisible(), true);
  firstSave.respond({ status: 503, body: "Try another save." });
  await page.getByText("Try another save.").waitFor();
  await button("Save to account").click();
  await mapRow.getByText(/Private/).waitFor();
  assert.equal(writes.length, 2);
  assert.equal(maps.get("map-0").listed, false);
  assert.equal(await button("Copy link", mapRow).count(), 0);
  await clickLink("Edit");
  await save();
  await page.getByRole("checkbox", { name: "List publicly in Community" }).check();
  await button("Update map").click();
  await mapRow.getByText(/Public/).waitFor();
  assert.equal(writes.at(-1).body.revision, 1);
  await button("Copy link", mapRow).click();
  await page.getByText("Map link copied.").waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), origin + "/play/bounceMaps?map=map-0");
  await clickLink("Edit");
  await nameInput.fill("Second map");
  const stale = defer("/api/bounceMap/create");
  await save();
  await button("Update map").click();
  await stale.received;
  stale.respond({ status: 409, body: "Map changed elsewhere." });
  await page.getByText("Map changed elsewhere.").waitFor();
  await button("Save private copy").click();
  await page.getByText("Second map", { exact: true }).waitFor();
  assert.equal(writes.at(-1).body.id, undefined);
  assert.equal(writes.at(-1).body.listed, false);
  const count = writes.length;
  await button("Delete").click();
  await button("Cancel", dialog("Delete map?")).click();
  assert.equal(writes.length, count);
  await button("Delete").click();
  await button("Delete map", dialog("Delete map?")).click();
  await mapRow.waitFor();
  assert.deepEqual(writes.at(-1).body, { id: "map-1", revision: 1 });
  assert.equal(maps.size, 1);

  const list = defer("/api/bounceMap/list");
  await tab("Community");
  await list.received;
  list.respond({ status: 500, body: "Library unavailable." });
  await page.getByText("Library unavailable.").waitFor();
  await button("Retry").click();
  await mapRow.waitFor();
  const late = defer("/api/bounceMap/list");
  await input("Search maps").fill("late");
  await late.received;
  await input("Search maps").fill("[A+B]");
  await mapRow.waitFor();
  late.respond({ json: { maps: [], pages: 1, page: 1, total: 0 } });
  await mapRow.getByRole("link", { name: "Host" }).click();
  await button("Host", page.locator(".setup-row").first()).click();
  const host = page.getByRole("dialog").filter({ hasText: setup.name });
  await host.getByText(name, { exact: true }).waitFor();
  await button("Host", host).click();
  await host.getByText("Choose the updated map.").waitFor();
  const { mapId, mapRevision, mapCode, gameType } = writes.at(-1).body;
  assert.deepEqual({ mapId, mapRevision, mapCode, gameType },
    { mapId: "map-0", mapRevision: 2, mapCode: "", gameType: "Bounce" });
  maps.get("map-0").revision++;
  await button("Choose map", host).click();
  await tab("Yours");
  await button("Select", dialog("Choose map")).click();
  await choose("Mode", "Arrows");
  await button("Host", host).click();
  await page.waitForURL(origin + "/game/fixture");
  assert.equal(writes.at(-1).body.mapRevision, 3);
  assert.deepEqual(errors, []);
  console.log("Account saves, errors, copies, deletion, search and host revisions passed.");

  const send = (name, data) => page.evaluate(([name, data]) => window.game.receive(name, data), [name, data]);
  const packets = (name) => page.evaluate(name => window.game.sent.filter(p => p.name === name).map(p => p.data), name);
  const selection = async () => (await packets("bounceSetMap")).at(-1);
  const map = decodeMapCode(maps.get("map-0").code).map;
  const init = { map, mapId: "map-0", mode: "Arrows", roundsToWin: 2 };
  const applied = (data) => send("bounceInit", { ...data, appliedBy: "one" });
  const stage = page.locator(".bounce-stage");
  await page.waitForFunction(() => window.game?.joined);
  await send("bounceInit", init);
  await button("Arena").click();
  await stage.getByText(new RegExp("Switchback")).waitFor();
  await button("Choose map", stage).click();
  await tab("Yours");
  await button("Use in lobby", stage).click();
  assert.deepEqual(await selection(), { mapId: "map-0", revision: 3 });
  maps.get("map-0").revision++;
  await send("bounceMapError", "The selected map changed.");
  await stage.getByText("The selected map changed.").waitFor();
  await button("Use in lobby", stage).click();
  assert.equal((await selection()).revision, 4);
  await applied(init);
  await button("Map editor", stage).click();
  const lobbyDraft = "bounce_draft_v2:map-maker:lobby-fixture";
  const readLobbyDraft = () => page.evaluate(key => JSON.parse(localStorage.getItem(key))?.map.name, lobbyDraft);
  await nameInput.fill("Lobby edit");
  await button("Use in lobby", stage).click();
  assert.equal(await button("Applying…", stage).isDisabled(), true);
  await send("bounceMapError", "Map was rejected.");
  await stage.getByText("Map was rejected.").waitFor();
  assert.equal(await nameInput.inputValue(), "Lobby edit");
  assert.equal(await readLobbyDraft(), "Lobby edit");
  await button("Use in lobby", stage).click();
  const edited = decodeMapCode((await selection()).mapCode).map;
  assert.equal(edited.name, "Lobby edit");
  const editedInit = { ...init, mapId: "custom", map: edited };
  await applied({ ...editedInit, map: { ...edited, name: "Different layout" } });
  await stage.getByText(/lobby changed/).waitFor();
  assert.equal(await readLobbyDraft(), "Lobby edit");
  assert.equal(await nameInput.inputValue(), "Lobby edit");
  await button("Use in lobby", stage).click();
  await send("hostId", "other");
  await button("Applying…", stage).waitFor({ state: "detached" });
  assert.equal(await button("Use in lobby", stage).count(), 0);
  assert.equal(await button("Save and share", stage).isEnabled(), true);
  await send("bounceInit", { ...editedInit, appliedBy: "two" });
  assert.equal(await readLobbyDraft(), "Lobby edit");
  await send("hostId", creator.id);
  await button("Use in lobby", stage).click();
  await applied(editedInit);
  await button("Map editor", stage).click();
  assert.equal(await readLobbyDraft(), undefined);
  await button("Test map", stage).click();
  await page.waitForFunction(() => window.meter.at(-1) === "Arrow ready");
  await page.keyboard.down("z");
  await page.waitForFunction(() => window.meter.at(-1)?.startsWith("Draw "));
  await button("Chat").click();
  await page.keyboard.up("z");
  await page.locator(".bounce-playtest:visible").waitFor({ state: "hidden" });
  await button("Arena").click();
  await page.waitForFunction(() => window.meter.at(-1)?.startsWith("Ready in"));
  assert.deepEqual(await packets("bounceInput"), []);
  await button("Back to editor").click();
  await button("Close", stage).click();
  await button("Choose map", stage).click();
  await tab("Yours");
  await button("Use in lobby", stage).click();
  await applied(init);
  await button("Map editor", stage).click();
  // The server sends another init just before the Match state. It can even
  // contain the same layout, e.g. after switching back to the edited map.
  await nameInput.fill("Unconfirmed lobby edit");
  await button("Use in lobby", stage).click();
  await send("bounceInit", { ...init, mapId: "custom", map: decodeMapCode((await selection()).mapCode).map });
  maps.delete("map-0");

  const world = new BounceWorld({ ...init, players, seed: 4 });
  const match = phase(0, "Match");
  await send("state", match);
  await send("history", { "-1": phase(-1, "Pregame"), "0": match });
  await send("bounceState", world.snapshot());
  await stage.locator(".bounce-scoreboard .bounce-score-dot").first().waitFor();
  assert.equal(await button("Map editor", stage).count(), 0);
  assert.equal(await readLobbyDraft(), "Unconfirmed lobby edit");
  console.log("Lobby selection, rejection, host changes, match start and local playtest isolation passed.");
  const points = [];
  for (const name of ["right", "Draw", "heavy"]) {
    const box = await button(name, stage).boundingBox();
    points.push({ x: box.x + box.width / 2, y: box.y + box.height / 2, id: points.length + 1 });
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points });
  }
  const held = async () => (await packets("bounceInput")).map(input =>
    Object.keys(input).filter(key => input[key]).sort().join(","));
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [points[1]] });
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [points[0]] });
  await session.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  assert.deepEqual(await held(), ["right", "right,special", "heavy,right,special", "heavy,right", "heavy", ""]);
  await page.keyboard.down("z");
  await page.evaluate(() => window.game.close());
  await page.waitForFunction(() => window.connections.length === 2 && window.game.joined);
  await page.keyboard.up("z");
  await page.keyboard.press("ArrowLeft");
  assert.deepEqual(await held(), []);
  await send("bounceInit", init);
  await send("bounceState", world.snapshot());
  await button("Draw", stage).waitFor();
  await page.keyboard.press("ArrowLeft");
  assert.deepEqual(await held(), ["left", ""]);
  for (let round = 1; round <= 2; round++) {
    world.killPlayer("two");
    world.step();
    await send("bounceState", world.snapshot());
    await stage.locator(".bounce-score-chip-out").waitFor();
    if (round === 1) await page.waitForFunction(() => window.meter.at(-1)?.includes("wins round 1"));
    for (let i = 0; i < 150 && world.phase === "intermission"; i++) world.step();
    await send("bounceState", world.snapshot());
    if (round === 1) {
      await stage.getByText("Round 2", { exact: true }).waitFor();
      await stage.locator(".bounce-score-chip-out").waitFor({ state: "detached" });
      for (let i = 0; i < 200 && world.phase === "countdown"; i++) world.step();
      await send("bounceState", world.snapshot());
    }
  }
  const extraInfo = { finalSnapshot: world.snapshot(), mode: init.mode, mapName: map.name, roundsToWin: 2 };
  const postgame = phase(-2, "Postgame", extraInfo);
  world.dispose();
  await send("state", postgame);
  await send("history", { "-2": postgame, "0": match });
  await button("Draw", stage).waitFor({ state: "detached" });
  await stage.getByText("2 ★").waitFor();
  assert.equal(await button("Map editor", stage).count(), 0);
  responses["/api/game/fixture/info"] = { type: "Bounce", endTime: Date.now() };
  responses["/api/game/fixture/review/data"] = {
    type: "Bounce", setup, startTime: Date.now() - 10000, endTime: Date.now(),
    gameTypeOptions: JSON.stringify({ mapId: init.mapId, mapCode: encodeMapCode(map), mode: init.mode }),
    history: JSON.stringify({ "-2": postgame, "0": match }),
    players: players.map(p => p.id), names: players.map(p => p.name),
    users: players.map(p => ({ id: p.userId, settings: {} })), spectators: [], left: [],
  };
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.goto(origin + "/game/fixture/review", { waitUntil: "domcontentloaded" });
  await stage.getByText("2 ★").waitFor();
  await stage.getByLabel(`${name} arena`).waitFor();
  await page.waitForFunction(() => window.meter.at(-1) === "Match complete");
  assert.equal(await button("Map editor", stage).count(), 0);
  assert.equal(await page.evaluate(() => window.connections.length), 0);
  assert.deepEqual(errors, []);
  console.log("Multi-touch, reconnect input gating, rounds and saved review passed.");
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    await run(browser);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
