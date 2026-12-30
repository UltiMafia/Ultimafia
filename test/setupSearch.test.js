const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");

function makeSetup(overrides = {}) {
  return {
    id: overrides.id || "s-default",
    _id: overrides._id ?? 1,
    gameType: overrides.gameType || "Mafia",
    name: overrides.name || "Setup",
    roles: overrides.roles || "[]",
    total: overrides.total ?? 10,
    played: overrides.played ?? 0,
    voteCount: overrides.voteCount ?? 0,
    featured: Boolean(overrides.featured),
    ranked: Boolean(overrides.ranked),
    competitive: Boolean(overrides.competitive),
    creator: overrides.creator || "creator-1",
  };
}

function matchesSearch(doc, filter) {
  if (filter.gameType && doc.gameType !== filter.gameType) return false;
  if (filter.creator) {
    if (typeof filter.creator === "object" && filter.creator.$exists) {
      if (!doc.creator) return false;
    } else if (String(doc.creator) !== String(filter.creator)) {
      return false;
    }
  }
  if (filter.total) {
    if (filter.total.$gte !== undefined && doc.total < filter.total.$gte) return false;
    if (filter.total.$lte !== undefined && doc.total > filter.total.$lte) return false;
  }
  if (filter.featured !== undefined && doc.featured !== filter.featured) return false;
  if (filter.ranked !== undefined && doc.ranked !== filter.ranked) return false;
  if (filter.competitive !== undefined && doc.competitive !== filter.competitive) return false;
  if (filter._id && filter._id.$in) {
    if (!filter._id.$in.some((id) => String(id) === String(doc._id))) return false;
  }
  return true;
}

function sortDocs(docs, sortSpec) {
  const entries = Object.entries(sortSpec || {});
  if (!entries.length) return docs;
  return docs.slice().sort((a, b) => {
    for (const [key, dir] of entries) {
      const av = a[key] ?? 0;
      const bv = b[key] ?? 0;
      if (av === bv) continue;
      return (av < bv ? -1 : 1) * dir;
    }
    return 0;
  });
}

function createSearchHarness(records, { favSetupIds = [], sessionUserId = "000000000000000000000001" } = {}) {
  const file = fs.readFileSync(path.join(root, "routes/setup.js"), "utf8");
  const start = file.indexOf("const DEFAULT_MAX_SLOTS =");
  const end = file.indexOf("function calculateStats(", start);
  assert(start >= 0 && end > start, "search route block not found in routes/setup.js");

  const calls = [];

  function FakeObjectId(id) {
    this.id = id;
    this.toString = () => String(id);
  }

  const context = {
    router: {
      get(routePath, fn) {
        if (routePath === "/search") this.handler = fn;
      },
    },
    requestUserObjectId: async () => sessionUserId,
    routeUtils: { verifyLoggedIn: async () => null },
    utils: { verifyGameType: (g) => ["Mafia", "Chess", "Battleship", "Bounce"].includes(g) },
    markFavSetups: async () => {},
    mongoose: { Types: { ObjectId: FakeObjectId } },
    logger: {
      error(e) {
        throw e;
      },
    },
    models: {
      User: {
        findOne: () => ({
          select: () => ({
            lean: async () => ({ _id: "creator-1" }),
            then: (resolve, reject) =>
              Promise.resolve({ favSetups: favSetupIds.map((_id) => ({ _id })) }).then(
                resolve,
                reject
              ),
          }),
        }),
      },
      Setup: {
        find(search) {
          const call = { search, sort: null };
          calls.push(call);
          let rows = records.filter((doc) => matchesSearch(doc, search));
          const chain = {
            sort(spec) {
              call.sort = { ...spec };
              rows = sortDocs(rows, spec);
              return this;
            },
            skip(n) {
              rows = rows.slice(n);
              return this;
            },
            limit(n) {
              rows = rows.slice(0, n);
              return this;
            },
            select() {
              return this;
            },
            populate() {
              return Promise.resolve(rows);
            },
          };
          return chain;
        },
        countDocuments: async (search) =>
          records.filter((doc) => matchesSearch(doc, search)).length,
      },
    },
  };

  vm.runInNewContext(file.slice(start, end), context);
  assert(context.router.handler, "/search handler not registered");

  return {
    calls,
    async search(query) {
      const res = {
        setHeader() {},
        send(body) {
          this.body = body;
        },
      };
      await context.router.handler({ query }, res);
      return JSON.parse(JSON.stringify(res.body));
    },
  };
}

function sampleSetups() {
  return [
    makeSetup({ id: "r10-new-low", _id: 5, total: 10, played: 20, ranked: true, voteCount: 50 }),
    makeSetup({ id: "r10-old-high", _id: 1, total: 10, played: 500, ranked: true, voteCount: 5 }),
    makeSetup({ id: "r10-mid-tied-a", _id: 2, total: 10, played: 100, ranked: true, featured: true, voteCount: 10 }),
    makeSetup({ id: "r10-mid-tied-b", _id: 4, total: 10, played: 100, ranked: true, featured: true, voteCount: 15 }),
    makeSetup({ id: "r12-high", _id: 6, total: 12, played: 900, ranked: true, featured: true, voteCount: 30 }),
    makeSetup({ id: "u10-top", _id: 3, total: 10, played: 800, ranked: false, voteCount: 2 }),
    makeSetup({ id: "r8-only", _id: 7, total: 8, played: 300, ranked: true, voteCount: 1 }),
  ];
}

describe("/api/setup/search player count filtering and sorting", function () {
  it("filters by exact playerCount and sorts by played desc with _id tiebreaker", async function () {
    const { search, calls } = createSearchHarness(sampleSetups());
    const body = await search({ gameType: "Mafia", playerCount: "10" });
    assert.deepStrictEqual({ ...calls[0].search.total }, { $gte: 10, $lte: 10 });
    assert.deepStrictEqual(Object.keys(calls[0].sort), ["played", "_id"]);
    assert.deepStrictEqual(calls[0].sort, { played: -1, _id: -1 });
    assert.deepStrictEqual(
      body.setups.map((s) => s.id),
      ["u10-top", "r10-old-high", "r10-mid-tied-b", "r10-mid-tied-a", "r10-new-low"]
    );
  });

  it("defaults ranked playerCount search to played desc instead of newest", async function () {
    const { search, calls } = createSearchHarness(sampleSetups());
    const body = await search({ gameType: "Mafia", option: "ranked", playerCount: "10" });
    assert.deepStrictEqual(Object.keys(calls[0].sort), ["played", "_id"]);
    assert.strictEqual(calls[0].search.ranked, true);
    assert.deepStrictEqual(
      body.setups.map((s) => s.id),
      ["r10-old-high", "r10-mid-tied-b", "r10-mid-tied-a", "r10-new-low"]
    );
  });

  it("defaults ranked exact minSlots=maxSlots and narrowed ranges to played desc", async function () {
    const exact = createSearchHarness(sampleSetups());
    await exact.search({ gameType: "Mafia", option: "ranked", minSlots: "10", maxSlots: "10" });
    assert.deepStrictEqual(Object.keys(exact.calls[0].sort), ["played", "_id"]);

    const range = createSearchHarness(sampleSetups());
    const rangeBody = await range.search({
      gameType: "Mafia",
      option: "ranked",
      minSlots: "8",
      maxSlots: "10",
    });
    assert.deepStrictEqual(Object.keys(range.calls[0].sort), ["played", "_id"]);
    assert.deepStrictEqual(rangeBody.setups[0].id, "r10-old-high");
    assert(rangeBody.setups.some((s) => s.id === "r8-only"));
    assert(!rangeBody.setups.some((s) => s.id === "r12-high"));
  });

  it("defaults featured, favorites, and yours playerCount searches to played desc", async function () {
    const featured = createSearchHarness(sampleSetups());
    await featured.search({ gameType: "Mafia", option: "featured", playerCount: "10" });
    assert.deepStrictEqual(Object.keys(featured.calls[0].sort), ["played", "_id"]);

    const favorites = createSearchHarness(sampleSetups(), { favSetupIds: [1, 5] });
    const favBody = await favorites.search({
      gameType: "Mafia",
      option: "favorites",
      playerCount: "10",
    });
    assert.deepStrictEqual(Object.keys(favorites.calls[0].sort), ["played", "_id"]);
    assert.deepStrictEqual(favBody.setups.map((s) => s.id), ["r10-old-high", "r10-new-low"]);

    const yours = createSearchHarness(sampleSetups());
    await yours.search({ gameType: "Mafia", option: "yours", playerCount: "10" });
    assert.deepStrictEqual(Object.keys(yours.calls[0].sort), ["played", "_id"]);
  });

  it("preserves newest default on ranked when no player-count filter is active", async function () {
    const unfiltered = createSearchHarness(sampleSetups());
    await unfiltered.search({ gameType: "Mafia", option: "ranked" });
    assert.deepStrictEqual(unfiltered.calls[0].sort, { _id: -1 });

    const defaultRange = createSearchHarness(sampleSetups());
    await defaultRange.search({
      gameType: "Mafia",
      option: "ranked",
      minSlots: "1",
      maxSlots: "50",
    });
    assert.deepStrictEqual(defaultRange.calls[0].sort, { _id: -1 });

    const lobbyMinOnly = createSearchHarness(sampleSetups());
    await lobbyMinOnly.search({
      gameType: "Mafia",
      option: "ranked",
      minSlots: "3",
    });
    assert.deepStrictEqual(lobbyMinOnly.calls[0].sort, { _id: -1 });
  });

  it("respects explicit sortBy even when playerCount is set", async function () {
    const newest = createSearchHarness(sampleSetups());
    const newestBody = await newest.search({
      gameType: "Mafia",
      option: "ranked",
      playerCount: "10",
      sortBy: "newest",
    });
    assert.deepStrictEqual(newest.calls[0].sort, { _id: -1 });
    assert.strictEqual(newestBody.setups[0].id, "r10-new-low");

    const upvoted = createSearchHarness(sampleSetups());
    const upvotedBody = await upvoted.search({
      gameType: "Mafia",
      option: "popular",
      playerCount: "10",
      sortBy: "upvoted",
    });
    assert.deepStrictEqual(upvoted.calls[0].sort, { voteCount: -1 });
    assert.strictEqual(upvotedBody.setups[0].id, "r10-new-low");
  });

  it("rejects invalid or contradictory slot params safely without querying", async function () {
    const { search, calls } = createSearchHarness(sampleSetups());
    const badQueries = [
      { gameType: "Mafia", playerCount: "0" },
      { gameType: "Mafia", playerCount: "-5" },
      { gameType: "Mafia", playerCount: "abc" },
      { gameType: "Mafia", playerCount: "3.5" },
      { gameType: "Mafia", playerCount: "10abc" },
      { gameType: "Mafia", playerCount: ["10", "12"] },
      { gameType: "Mafia", minSlots: "abc" },
      { gameType: "Mafia", maxSlots: "-1" },
      { gameType: "Mafia", minSlots: "12", maxSlots: "8" },
      { gameType: "Mafia", playerCount: "8", minSlots: "10" },
    ];
    for (const q of badQueries) {
      const res = await search(q);
      assert.deepStrictEqual(res, { setups: [], pages: 0 }, `expected empty for ${JSON.stringify(q)}`);
    }
    assert.strictEqual(calls.length, 0);
  });

  it("treats minSlots=0 as no lower bound for legacy compatibility", async function () {
    const { search, calls } = createSearchHarness(sampleSetups());
    await search({ gameType: "Mafia", minSlots: "0", option: "popular" });
    assert.strictEqual(calls[0].search.total, undefined);
    assert.deepStrictEqual(calls[0].sort, { played: -1 });
  });
});
