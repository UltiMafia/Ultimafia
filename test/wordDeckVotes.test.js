const assert = require("node:assert/strict");
const { createFingerprintMongo } = require("./helpers/fingerprintMongo");

describe("word deck voting", function () {
  this.timeout(20000);
  let database;
  let models;
  let votesRouter;
  const previous = new Map();

  function replace(relative, exports) {
    const filename = require.resolve(relative);
    if (!previous.has(filename)) previous.set(filename, require.cache[filename]);
    require.cache[filename] = { id: filename, filename, loaded: true, exports };
  }

  function reload(relative) {
    const filename = require.resolve(relative);
    if (!previous.has(filename)) previous.set(filename, require.cache[filename]);
    delete require.cache[filename];
    return require(relative);
  }

  function postVote() {
    const layer = votesRouter.stack.find(
      (entry) => entry.route && entry.route.path === "/" && entry.route.methods.post,
    );
    return layer.route.stack[0].handle;
  }

  function request(body) {
    return { session: { user: { id: "voter1" } }, body, headers: {}, connection: {} };
  }

  function response() {
    return {
      statusCode: 200,
      body: null,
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

  before(async function () {
    database = await createFingerprintMongo();
    models = database.models;
    replace("../db/models", models);
    replace("../modules/redis", {
      async getBasicUserInfo(id) {
        return { id, name: id, avatar: false };
      },
    });
    replace("../modules/logging", () => ({
      error(error) {
        throw error;
      },
      warn() {},
      info() {},
    }));
    replace("../routes/utils", {
      async verifyLoggedIn(req) {
        return req.session?.user?.id || null;
      },
      async verifyPermission() {
        return true;
      },
      async rateLimit() {
        return true;
      },
    });
    votesRouter = reload("../routes/votes");
  });

  beforeEach(async function () {
    await models.WordDeck.deleteMany({});
    await models.ForumVote.deleteMany({});
    await models.WordDeck.create({
      id: "word1",
      name: "Words",
      words: ["apple", "banana"],
      voteCount: 0,
    });
  });

  after(async function () {
    for (const [filename, saved] of [...previous.entries()].reverse()) {
      if (saved) require.cache[filename] = saved;
      else delete require.cache[filename];
    }
    if (database) await database.close();
  });

  it("upvotes, switches, and removes a word deck vote", async function () {
    const handler = postVote();

    let res = response();
    await handler(
      request({ item: "word1", itemType: "wordDeck", direction: 1 }),
      res,
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, "1");
    assert.equal((await models.WordDeck.findOne({ id: "word1" }).lean()).voteCount, 1);
    assert.equal(
      (await models.ForumVote.findOne({ voter: "voter1", item: "word1" }).lean()).direction,
      1,
    );

    res = response();
    await handler(
      request({ item: "word1", itemType: "wordDeck", direction: -1 }),
      res,
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, "-1");
    assert.equal((await models.WordDeck.findOne({ id: "word1" }).lean()).voteCount, -1);
    assert.equal(
      (await models.ForumVote.findOne({ voter: "voter1", item: "word1" }).lean()).direction,
      -1,
    );

    res = response();
    await handler(
      request({ item: "word1", itemType: "wordDeck", direction: -1 }),
      res,
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, "0");
    assert.equal((await models.WordDeck.findOne({ id: "word1" }).lean()).voteCount, 0);
    assert.equal(
      await models.ForumVote.countDocuments({ voter: "voter1", item: "word1" }),
      0,
    );
  });
});
