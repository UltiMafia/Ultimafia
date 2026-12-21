const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");

// Load the real query helpers from routes/utils.js without connecting to Mongo/Redis.
function realRouteUtils() {
  const source = fs.readFileSync(path.join(root, "routes/utils.js"), "utf8");
  const consts = source.match(/const nonAlphaNumRegex = .*;/);
  assert(consts, "nonAlphaNumRegex not found");
  const start = source.indexOf("function strParseAlphaNum(");
  const end = source.indexOf("function timeDisplay(", start);
  assert(start >= 0 && end > start, "search query helpers not found");
  const helpers = source.slice(start, end).trim();
  return vm.runInNewContext(
    `${consts[0]}\n${helpers}\n({ strParseAlphaNum, escapeRegExp })`
  );
}

function makeUser(id, name, deleted = false) {
  return { id, name, avatar: false, deleted };
}

function sampleUsers() {
  return [
    makeUser("u1", "Butt-Head"),
    makeUser("u2", "Butthead"),
    makeUser("u3", "Butt"),
    makeUser("u4", "Butt-Head-Fan"),
    makeUser("u5", "Buttercup"),
    makeUser("u6", "Deleted-Butt", true),
  ];
}

// In-memory subset of the aggregation pipeline stages used by /searchName.
function createAggregate(records) {
  return async function (pipeline) {
    let rows = records.slice();
    for (const stage of pipeline) {
      if (stage.$match) {
        const { name, deleted } = stage.$match;
        assert.strictEqual(deleted, false, "unexpected $match filter");
        rows = rows.filter((r) => r.deleted === false && name.test(r.name));
      } else if (stage.$addFields) {
        rows = rows.map((r) => {
          const out = { ...r };
          for (const [field, spec] of Object.entries(stage.$addFields)) {
            if (spec.$regexMatch) {
              const re = new RegExp(
                spec.$regexMatch.regex,
                spec.$regexMatch.options || ""
              );
              assert.strictEqual(spec.$regexMatch.input, "$name");
              out[field] = re.test(r.name);
            } else if (spec.$strLenCP) {
              assert.strictEqual(spec.$strLenCP, "$name");
              out[field] = Array.from(r.name).length;
            } else {
              throw new Error(`Unsupported $addFields field: ${field}`);
            }
          }
          return out;
        });
      } else if (stage.$sort) {
        const entries = Object.entries(stage.$sort);
        rows.sort((a, b) => {
          for (const [field, dir] of entries) {
            if (a[field] === b[field]) continue;
            return (a[field] < b[field] ? -1 : 1) * dir;
          }
          return 0;
        });
      } else if (stage.$limit !== undefined) {
        rows = rows.slice(0, stage.$limit);
      } else if (stage.$project) {
        rows = rows.map((r) => {
          const out = {};
          for (const [field, include] of Object.entries(stage.$project)) {
            if (include === 1) out[field] = r[field];
          }
          return out;
        });
      } else {
        throw new Error(`Unsupported pipeline stage: ${Object.keys(stage)[0]}`);
      }
    }
    return rows;
  };
}

function createSearchHandler(records) {
  const file = fs.readFileSync(path.join(root, "routes/user.js"), "utf8");
  const begin = file.indexOf('router.get("/searchName",');
  const end = file.indexOf('router.get("/online",', begin);
  assert(begin >= 0 && end > begin, "searchName route not found");
  const context = {
    router: {
      get(_, fn) {
        this.handler = fn;
      },
    },
    routeUtils: realRouteUtils(),
    constants: { mainUserSearchAmt: 20 },
    models: { User: { aggregate: createAggregate(records) } },
    redis: { getUserStatus: async () => "offline" },
    logger: {
      error(e) {
        throw e;
      },
    },
  };
  vm.runInNewContext(file.slice(begin, end), context);
  return async (query) => {
    const res = {
      setHeader() {},
      send(body) {
        this.body = body;
      },
    };
    await context.router.handler({ query: { query } }, res);
    return res.body;
  };
}

function createFind(records) {
  return function (filter) {
    let rows = records.filter((r) => {
      if (filter.deleted !== undefined && r.deleted !== filter.deleted) return false;
      if (filter.name && !filter.name.test(r.name)) return false;
      return true;
    });
    const chain = {
      select(projection) {
        const keys = projection.split(" ").filter((k) => !k.startsWith("-"));
        rows = rows.map((r) => {
          const out = {};
          for (const key of keys) out[key] = r[key];
          out.toJSON = () => ({ id: out.id, name: out.name, avatar: out.avatar });
          return out;
        });
        return this;
      },
      limit(n) {
        rows = rows.slice(0, n);
        return this;
      },
      sort(field) {
        const dir = field.startsWith("-") ? -1 : 1;
        const key = field.replace(/^-/, "");
        rows.sort((a, b) => dir * String(a[key]).localeCompare(String(b[key])));
        return this;
      },
      then(resolve, reject) {
        return Promise.resolve(rows).then(resolve, reject);
      },
    };
    return chain;
  };
}

function createChatUserSearch(records, onlineUsers = []) {
  const file = fs.readFileSync(path.join(root, "modules/chat.js"), "utf8");
  const begin = file.indexOf('socket.on("getUsers"');
  const end = file.indexOf('socket.on("newDMChannel"', begin);
  assert(begin >= 0 && end > begin, "getUsers socket handler not found");
  let handler;
  const context = {
    user: { id: "viewer" },
    utils: realRouteUtils(),
    constants: { chatUserOnlineAmt: 10, chatUserSearchAmt: 20 },
    models: { User: { find: createFind(records) } },
    redis: {
      getUserStatus: async () => "offline",
      getOnlineUsersInfo: async (n) => onlineUsers.slice(0, n),
    },
    logger: {
      error(e) {
        throw e;
      },
    },
    socket: {
      on(event, fn) {
        if (event === "getUsers") handler = fn;
      },
      send(event, payload) {
        context.sent = { event, payload };
      },
    },
  };
  vm.runInNewContext(file.slice(begin, end).trim(), context);
  assert(handler, "getUsers handler not registered");
  return async (query) => {
    context.sent = null;
    await handler(query);
    return context.sent;
  };
}

describe("user search with hyphens", function () {
  it("routes/utils escapeRegExp escapes regex metacharacters and keeps hyphens", function () {
    const { escapeRegExp } = realRouteUtils();
    assert.strictEqual(escapeRegExp("Butt-Head"), "Butt-Head");
    assert.strictEqual(escapeRegExp("a.b*c"), "a\\.b\\*c");
  });

  it("/api/user/searchName matches a hyphenated name typed verbatim", async function () {
    const search = createSearchHandler(sampleUsers());
    const names = (await search("Butt-Head")).map((u) => u.name);
    assert.strictEqual(names[0], "Butt-Head");
    assert(names.includes("Butt-Head-Fan"));
    assert(!names.includes("Butthead"));
    assert(!names.includes("Deleted-Butt"));
  });

  it("/api/user/searchName is case-insensitive for hyphenated names", async function () {
    const search = createSearchHandler(sampleUsers());
    const names = (await search("butt-head")).map((u) => u.name);
    assert.strictEqual(names[0], "Butt-Head");
  });

  it("/api/user/searchName ranks a prefix ahead of a shorter substring match", async function () {
    const search = createSearchHandler([
      makeUser("u1", "XButt-H"),
      makeUser("u2", "Butt-Head"),
    ]);
    const names = (await search("Butt-H")).map((u) => u.name);
    assert.deepStrictEqual(names, ["Butt-Head", "XButt-H"]);
  });

  it("/api/user/searchName still supports partial names", async function () {
    const search = createSearchHandler(sampleUsers());
    const names = (await search("Butt")).map((u) => u.name);
    assert(names.includes("Butt-Head"));
    assert(names.includes("Butt"));
  });

  it("/api/user/searchName treats regex characters literally instead of stripping them", async function () {
    const search = createSearchHandler(sampleUsers());
    // An unescaped dot would match the hyphen in Butt-Head and the second h in Butthead.
    assert.deepStrictEqual(await search("Butt.Head"), []);
    // Regex alternation must not become a pattern or throw.
    assert.deepStrictEqual(await search("Butt-Head|Butthead"), []);
    assert.deepStrictEqual(await search("(Butt"), []);
  });

  it("chat getUsers matches a hyphenated name typed verbatim", async function () {
    const getUsers = createChatUserSearch(sampleUsers());
    const sent = await getUsers("Butt-Head");
    assert.strictEqual(sent.event, "users");
    const names = sent.payload.map((u) => u.name);
    assert.strictEqual(names[0], "Butt-Head");
    assert(names.includes("Butt-Head-Fan"));
    assert(!names.includes("Butthead"));
  });

  it("chat getUsers treats regex characters literally", async function () {
    const getUsers = createChatUserSearch(sampleUsers());
    assert.deepStrictEqual((await getUsers("Butt.Head")).payload, []);
    assert.deepStrictEqual((await getUsers(".*")).payload, []);
  });

  it("chat getUsers keeps returning online users for an empty query", async function () {
    const online = [{ id: "u1", name: "Butt-Head" }];
    const getUsers = createChatUserSearch(sampleUsers(), online);
    const sent = await getUsers("");
    assert.deepStrictEqual(sent.payload, online);
  });
});
