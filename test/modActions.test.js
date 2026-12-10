const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
function clientNames() {
  const source = fs.readFileSync(path.join(root, "react_main/src/pages/Policy/Moderation/commands.js"), "utf8");
  const start = source.indexOf("export function useModCommands(");
  assert(start >= 0, "client command registry not found");
  const context = { useContext: () => ({}), SiteInfoContext: {}, useErrorAlert: () => () => {}, MaxGroupNameLength: 100, MaxCategoryNameLength: 100, MaxBoardNameLength: 100, MaxBoardDescLength: 100, lobbies: [] };
  return Object.keys(vm.runInNewContext(`(${source.slice(start).replace("export function", "function")})`, context)({}, () => {}, () => {})).sort();
}

function createHandler(records, names) {
  const file = fs.readFileSync(path.join(root, "routes/mod.js"), "utf8");
  const begin = file.indexOf('router.get("/actions",');
  const end = file.indexOf('router.get("/announcements",', begin);
  assert(begin >= 0 && end > begin, "actions route not found");
  const utils = fs.readFileSync(path.join(root, "routes/utils.js"), "utf8");
  const utilStart = utils.indexOf("async function modelPageQuery(");
  const utilEnd = utils.indexOf("async function createModAction(", utilStart);
  assert(utilStart >= 0 && utilEnd > utilStart, "pagination helper not found");
  const model = {
    find(filter) {
      let rows = records.filter((r) => {
        if (filter.name && typeof filter.name === "string" && r.name !== filter.name) return false;
        if (filter.name && filter.name.$in && !filter.name.$in.includes(r.name)) return false;
        if (filter.date && filter.date.$lt !== undefined && !(r.date < filter.date.$lt)) return false;
        if (filter.date && filter.date.$gt !== undefined && !(r.date > filter.date.$gt)) return false;
        return true;
      });
      const chain = {
        select() { return this; },
        sort(field) { rows.sort((a, b) => field[0] === "-" ? b.date - a.date : a.date - b.date); return this; },
        limit(n) { rows = rows.slice(0, n); return this; },
        populate() { return this; },
        then(resolve, reject) { return Promise.resolve(rows).then(resolve, reject); },
      };
      return chain;
    },
  };
  const context = { router: { get(_, fn) { this.handler = fn; } }, models: { ModAction: model }, constants: { modActionPageSize: 7 }, publicModActionNames: names, hideAppealVoteReason: (x) => x, logger: { error(e) { throw e; } }, errors: { serverError() { throw new Error("route failed"); } } };
  context.routeUtils = { modelPageQuery: vm.runInNewContext(`(${utils.slice(utilStart, utilEnd).trim()})`) };
  vm.runInNewContext(file.slice(begin, end), context);
  return async (query = {}) => {
    const res = { setHeader() {}, send(body) { this.body = body; } };
    await context.router.handler({ query }, res);
    return res.body;
  };
}

describe("public moderation action log", function () {
  it("filters unrenderable actions before paginating, including direct actionType queries", async function () {
    const names = clientNames();
    assert(names.includes("Site Ban"));
    assert(!names.includes("Fingerprint Diagnostics View"));
    const records = [];
    for (let i = 0; i < 8; i++) records.push({ name: "Fingerprint Diagnostics View", date: 100 - i });
    for (let i = 0; i < 9; i++) records.push({ name: "Site Ban", date: 80 - i });
    const get = createHandler(records, names);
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

  it("keeps the public allowlist aligned with actual client command names", function () {
    const publicNames = require("../data/publicModActionNames.json");
    assert.deepStrictEqual([...publicNames].sort(), clientNames());
  });
});
