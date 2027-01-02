const assert = require("assert");
const constants = require("../data/constants");
const { loadUserRouter } = require("./helpers/loadRouters");
const { loadModule } = require("./helpers/vmModuleLoader");

// Load the real query helpers from routes/utils.js without connecting to Mongo/Redis.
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
}, { missing: "empty" });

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
  const router = loadUserRouter({
    models: { User: { aggregate: createAggregate(records) } },
    routeUtils: { escapeRegExp: realRouteUtils.escapeRegExp },
    redis: { getUserStatus: async () => "offline" },
  });
  const layer = router.stack.find(
    (entry) => entry.route?.path === "/searchName" && entry.route.methods.get
  );
  assert.ok(layer, "searchName route not found");
  const handler = layer.route.stack[0].handle;
  return async (query) => {
    const res = {
      setHeader() {},
      send(body) {
        this.body = body;
      },
    };
    await handler({ query: { query } }, res);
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

function awaitable(value) {
  const chain = {
    select() { return chain; },
    limit() { return chain; },
    sort() { return chain; },
    populate() { return chain; },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
  };
  return chain;
}

function createChatUserSearch(records, onlineUsers = []) {
  let connectionHandler;
  const sockets = {
    SocketServer: class {
      on(event, handler) {
        if (event === "connection") connectionHandler = handler;
      }
    },
  };
  const models = {
    User: { find: createFind(records) },
    ChatChannel: { find: () => awaitable([]) },
    ChannelOpen: { find: () => awaitable([]) },
    Notification: { find: () => awaitable([]) },
  };
  const redis = {
    authenticateToken: async () => "viewer",
    getBasicUserInfo: async () => ({ id: "viewer" }),
    getUserPermissions: async () => ({ rank: 0 }),
    getUserStatus: async () => "offline",
    getOnlineUsersInfo: async (n) => onlineUsers.slice(0, n),
  };
  const originalProcessOn = process.on;
  process.on = function () {
    return process;
  };
  try {
    loadModule("modules/chat.js", {
      dotenv: { config: () => ({}) },
      shortid: require("shortid"),
      md5: require("md5"),
      "../lib/sockets": sockets,
      "./logging": () => ({ error(e) { throw e; } }),
      "../db/db": {},
      "../db/models": models,
      "./redis": redis,
      "../data/constants": constants,
      "../routes/utils": {
        escapeRegExp: realRouteUtils.escapeRegExp,
        validProp: () => true,
        getModIds: async () => [],
      },
      "./blocks": { usersBlockEachOther: async () => false },
      "./dmGate": { getDmAccess: async () => ({ locked: false }) },
      "./socketGroup": { addSocket() {}, removeSocket() {} },
      "./siteSender": {},
    }, { missing: "empty" });
  } finally {
    process.on = originalProcessOn;
  }
  assert.ok(connectionHandler, "chat connection handler not registered");
  const handlers = {};
  let sent = null;
  const socket = {
    on(event, handler) {
      handlers[event] = handler;
    },
    send(event, payload) {
      if (event === "users") sent = { event, payload };
    },
  };
  const ready = (async () => {
    await connectionHandler(socket);
    await handlers.auth("token");
  })();
  return async (query) => {
    await ready;
    sent = null;
    await handlers.getUsers(query);
    return sent;
  };
}

describe("user search with hyphens", function () {
  it("routes/utils escapeRegExp escapes regex metacharacters and keeps hyphens", function () {
    const { escapeRegExp } = realRouteUtils;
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
