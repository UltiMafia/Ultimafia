const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const publicModLog = require("../modules/publicModLog");

function clientNames() {
  const source = fs.readFileSync(path.join(root, "react_main/src/pages/Policy/Moderation/commands.js"), "utf8");
  const start = source.indexOf("export function useModCommands(");
  assert(start >= 0, "client command registry not found");
  const context = { useContext: () => ({}), SiteInfoContext: {}, useErrorAlert: () => () => {}, MaxGroupNameLength: 100, MaxCategoryNameLength: 100, MaxBoardNameLength: 100, MaxBoardDescLength: 100, lobbies: [] };
  return Object.keys(vm.runInNewContext(`(${source.slice(start).replace("export function", "function")})`, context)({}, () => {}, () => {})).sort();
}

function createModel(records) {
  return {
    find(filter) {
      let rows = records.filter((r) => {
        if (filter.name && typeof filter.name === "string" && r.name !== filter.name) return false;
        if (filter.name && filter.name.$in && !filter.name.$in.includes(r.name)) return false;
        if (filter.date && filter.date.$gte !== undefined && !(r.date >= filter.date.$gte)) return false;
        if (filter.date && filter.date.$lt !== undefined && !(r.date < filter.date.$lt)) return false;
        if (filter.date && filter.date.$gt !== undefined && !(r.date > filter.date.$gt)) return false;
        if (filter.modId && filter.modId.$in && !filter.modId.$in.includes(r.modId)) return false;
        return true;
      });
      const chain = {
        select() { return this; },
        sort(field) {
          const dir = typeof field === "string" ? (field[0] === "-" ? -1 : 1) : (Object.values(field)[0] || 1);
          rows.sort((a, b) => dir * (a.date - b.date));
          return this;
        },
        limit(n) { rows = rows.slice(0, n); return this; },
        populate() { return this; },
        lean() { return this; },
        then(resolve, reject) { return Promise.resolve(rows).then(resolve, reject); },
      };
      return chain;
    },
  };
}

// The route body runs in a VM, so the real reason-redaction helper is extracted
// from its own source and bound to the real policy module instead of re-written.
function realHideAppealVoteReason() {
  const file = fs.readFileSync(path.join(root, "routes/mod.js"), "utf8");
  const begin = file.indexOf("function hideAppealVoteReason(");
  assert(begin >= 0, "hideAppealVoteReason not found");
  const end = file.indexOf("\n}", begin) + 2;
  return vm.runInNewContext(`(${file.slice(begin, end)})`, { publicModLog });
}

function createHandler(records, users = []) {
  const file = fs.readFileSync(path.join(root, "routes/mod.js"), "utf8");
  const begin = file.indexOf('router.get("/actions",');
  const end = file.indexOf('router.get("/announcements",', begin);
  assert(begin >= 0 && end > begin, "actions route not found");
  const utils = fs.readFileSync(path.join(root, "routes/utils.js"), "utf8");
  const utilStart = utils.indexOf("async function modelPageQuery(");
  const utilEnd = utils.indexOf("async function createModAction(", utilStart);
  assert(utilStart >= 0 && utilEnd > utilStart, "pagination helper not found");
  const context = { router: { get(_, fn) { this.handler = fn; } }, models: { ModAction: createModel(records), User: createModel(users) }, constants: { modActionPageSize: 7 }, publicModLog, hideAppealVoteReason: realHideAppealVoteReason(), logger: { error(e) { throw e; } }, errors: { serverError() { throw new Error("route failed"); } } };
  context.routeUtils = { modelPageQuery: vm.runInNewContext(`(${utils.slice(utilStart, utilEnd).trim()})`) };
  vm.runInNewContext(file.slice(begin, end), context);
  return async (query = {}) => {
    const res = { setHeader() {}, send(body) { this.body = body; } };
    await context.router.handler({ query }, res);
    return res.body;
  };
}

// The member activity feed reads the same collection through its own helper.
function createFeed(records) {
  const file = fs.readFileSync(path.join(root, "routes/siteActivity.js"), "utf8");
  const begin = file.indexOf("async function fetchModActions(");
  const end = file.indexOf("async function fetchReports(", begin);
  assert(begin >= 0 && end > begin, "feed fetcher not found");
  const context = {
    models: { ModAction: createModel(records) },
    truncate: (text) => text,
    publicModLog,
  };
  return vm.runInNewContext(`(${file.slice(begin, end).trim()})`, context);
}

describe("public moderation action log", function () {
  it("filters unrenderable actions before paginating, including direct actionType queries", async function () {
    const names = clientNames();
    assert(names.includes("Site Ban"));
    assert(!names.includes("Fingerprint Diagnostics View"));
    const records = [];
    for (let i = 0; i < 8; i++) records.push({ name: "Fingerprint Diagnostics View", date: 100 - i });
    for (let i = 0; i < 9; i++) records.push({ name: "Site Ban", date: 80 - i });
    const get = createHandler(records);
    const first = await get();
    assert.strictEqual(first.length, 7);
    assert(first.every((r) => r.name === "Site Ban"));
    const second = await get({ last: String(first[first.length - 1].date) });
    assert.strictEqual(second.length, 2);
    const previous = await get({ first: String(second[0].date) });
    assert.deepStrictEqual(Array.from(previous, (r) => r.date), Array.from(first, (r) => r.date));
    assert.strictEqual((await get({ actionType: "Fingerprint Diagnostics View" })).length, 0);
    assert.strictEqual((await get({ actionType: "Site Ban" })).length, 7);
  });

  const privateAppealNames = [
    "Vote On Ban Appeal",
    "Ban Appeal Vote",
    "Ban Appeal Tally",
    "Accept Ban Appeal",
    "Deny Ban Appeal",
  ];

  it("hides every ban appeal action even with direct filters", async function () {
    const get = createHandler(privateAppealNames.map((name, i) => ({ name, date: 100 - i })));
    assert.deepStrictEqual(Array.from(await get(), (action) => action.name), []);
    for (const actionType of privateAppealNames)
      assert.strictEqual((await get({ actionType })).length, 0);
  });

  it("hides appeal decisions with historical decisive voters too", async function () {
    const records = [
      { name: "Accept Ban Appeal", date: 100, modId: "decisiveAdmin", args: ["bannedUser", "appeal1"] },
      { name: "Deny Ban Appeal", date: 90, modId: "decisiveAdmin", args: ["bannedUser", "appeal2"] },
      { name: "Site Ban", date: 80, modId: "decisiveAdmin", args: ["bannedUser", "1 day"] },
    ];
    const get = createHandler(records, [{ id: "decisiveAdmin", name: "DecisiveAdmin" }]);
    const all = await get();
    assert.deepStrictEqual(Array.from(all, (action) => action.name), ["Site Ban"]);
    assert.strictEqual(all[0].modId, "decisiveAdmin");

    const filtered = await get({ staffName: "DecisiveAdmin" });
    assert.deepStrictEqual(Array.from(filtered, (action) => action.name), ["Site Ban"]);
    assert.strictEqual((await get({ staffName: "DecisiveAdmin", actionType: "Deny Ban Appeal" })).length, 0);
  });

  it("keeps public actions renderable without publishing private console commands", function () {
    const publicNames = require("../data/publicModActionNames.json");
    const names = clientNames();
    assert(names.includes("Ban Appeal Vote"));
    assert(names.includes("Ban Appeal Tally"));
    const privateNames = [...privateAppealNames, "Link Accounts", "Unlink Accounts"];
    assert.deepStrictEqual([...publicNames].sort(), names.filter((name) => !privateNames.includes(name)));
  });

  it("keeps both manual account actions out of public log and feed queries", async function () {
    const records = ["Link Accounts", "Unlink Accounts"].map((name, i) => ({
      _id: name, name, date: 100 - i, args: ["one", "two"],
    }));
    const get = createHandler(records);
    assert.strictEqual((await get()).length, 0);
    for (const { name } of records)
      assert.strictEqual((await get({ actionType: name })).length, 0);
    assert.strictEqual((await createFeed(records)(0, 10)).length, 0);
  });

  it("keeps every alias label public and pointed at a stored action name", function () {
    const aliases = require("../data/publicModActionAliases.json");
    const publicNames = require("../data/publicModActionNames.json");
    for (const [label, storedNames] of Object.entries(aliases)) {
      assert(publicNames.includes(label), `${label} must stay in the public allowlist`);
      assert(Array.isArray(storedNames) && storedNames.length > 0, `${label} needs a stored name`);
      assert(!publicNames.includes(storedNames[0]), `${label} maps to a name the log does not store`);
      assert.deepStrictEqual(publicModLog.storedNamesForActionType(label), storedNames);
    }
  });

  it("returns contributor credit history under the label the client filters by", async function () {
    const records = [
      { name: "Manage Contributor Credit", date: 50, args: ["userA", "coder"] },
      { name: "Manage Contributor Credit", date: 49, args: ["userB", "designer"] },
      { name: "Adjust Competitive Points", date: 60, args: ["game1", "userC", "5"] },
    ];
    const get = createHandler(records);

    const all = await get();
    assert.deepStrictEqual(Array.from(all, (r) => r.name), ["Manage Credits", "Manage Credits"]);

    const filtered = await get({ actionType: "Manage Credits" });
    assert.deepStrictEqual(Array.from(filtered, (r) => r.name), ["Manage Credits", "Manage Credits"]);
  });

  it("applies the same public policy to the member activity feed, before its limit", async function () {
    const records = [];
    for (let i = 0; i < 10; i++) records.push({ _id: `private${i}`, name: "Fingerprint Diagnostics View", date: 1000 - i, modId: "mod", args: ["userX"] });
    for (const name of privateAppealNames)
      records.push({ _id: name, name, date: 500, modId: "mod", args: ["bannedUser", "appeal1", "deny"], reason: "secret justification" });
    records.push({ _id: "decision", name: "Deny Ban Appeal", date: 450, modId: "mod", args: ["bannedUser", "appeal1"] });
    records.push({ _id: "credit", name: "Manage Contributor Credit", date: 400, modId: "mod", args: ["user9", "artist"] });
    records.push({ _id: "ban", name: "Site Ban", date: 300, modId: "mod", args: ["user8", "1 day"] });

    const feed = createFeed(records);
    const page = await feed(0, 3);

    assert.deepStrictEqual(Array.from(page, (r) => r.targetLabel), ["Manage Credits", "Site Ban"]);
    assert(page.every((r) => !String(r.contentPreview).includes("secret justification")));
    assert.strictEqual(page[0].contentPreview, "user9 artist");

    const everything = await feed(0, 50);
    assert.strictEqual(everything.length, 2);
    assert(everything.every((r) => r.targetLabel !== "Fingerprint Diagnostics View"));
    assert(everything.every((r) => !["Accept Ban Appeal", "Deny Ban Appeal", "Vote On Ban Appeal", "Ban Appeal Vote", "Ban Appeal Tally"].includes(r.targetLabel)));
  });
});
