const assert = require("assert");
const constants = require("../data/constants");
const { loadModRouter, routeUtils } = require("./helpers/loadRouters");
const { loadModule } = require("./helpers/vmModuleLoader");

const publicModLog = require("../modules/publicModLog");

const realRouteUtils = loadModule("routes/utils.js", {
  shortid: require("shortid"),
  "../db/models": {},
  "../modules/redis": {},
  "../lib/Random": require("../lib/Random"),
  "../data/constants": constants,
  "../json/names": require("../json/names"),
  "../lib/errors": require("../lib/errors"),
  "../modules/accountLinkage": {},
  "../modules/clientIp": {},
  utils: routeUtils(),
}, { missing: "empty" });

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

function createHandler(records, users = []) {
  const models = {
    ModAction: createModel(records),
    User: createModel(users),
  };
  const router = loadModRouter({
    models,
    routeUtils: { modelPageQuery: realRouteUtils.modelPageQuery },
  });
  const layer = router.stack.find(
    (entry) => entry.route?.path === "/actions" && entry.route.methods.get
  );
  assert.ok(layer, "actions route not found");
  const handler = layer.route.stack[0].handle;
  return async (query = {}) => {
    const res = { setHeader() {}, send(body) { this.body = body; } };
    await handler({ query }, res);
    return res.body;
  };
}

describe("public moderation action log", function () {
  it("filters unrenderable actions before paginating, including direct actionType queries", async function () {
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

  it("keeps both manual account actions out of public log queries", async function () {
    const records = ["Link Accounts", "Unlink Accounts"].map((name, i) => ({
      _id: name, name, date: 100 - i, args: ["one", "two"],
    }));
    const get = createHandler(records);
    assert.strictEqual((await get()).length, 0);
    for (const { name } of records)
      assert.strictEqual((await get({ actionType: name })).length, 0);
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
});
