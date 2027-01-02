const assert = require("node:assert/strict");
const { loadUserRouter } = require("./helpers/loadRouters");

function createAvatarShapesHandler(records) {
  let queries = 0;
  const router = loadUserRouter({
    models: {
      User: {
        find(filter) {
          queries++;
          let rows = records.filter((r) => {
            if (filter.id && filter.id.$in) {
              if (!filter.id.$in.includes(r.id)) return false;
            }
            if (filter.deleted !== undefined && r.deleted !== filter.deleted) {
              return false;
            }
            if (
              filter["settings.avatarShape"] !== undefined &&
              (r.settings && r.settings.avatarShape) !== filter["settings.avatarShape"]
            ) {
              return false;
            }
            return true;
          });
          const chain = {
            select() {
              return chain;
            },
            lean() {
              return Promise.resolve(
                rows.map((r) => ({ id: r.id }))
              );
            },
          };
          return chain;
        },
      },
    },
  });
  const layer = router.stack.find(
    (entry) => entry.route?.path === "/avatar-shapes" && entry.route.methods.get
  );
  assert.ok(layer, "avatar-shapes route not found");

  return {
    getQueries: () => queries,
    call: async (query) => {
      const res = {
        setHeader() {},
        send(body) {
          this.body = body;
        },
      };
      await layer.route.stack[0].handle({ query }, res);
      return res.body;
    },
  };
}

describe("GET /api/user/avatar-shapes", function () {
  const records = [
    { id: "square-1", deleted: false, settings: { avatarShape: "square" } },
    { id: "circle-1", deleted: false, settings: { avatarShape: "circle" } },
    { id: "square-deleted", deleted: true, settings: { avatarShape: "square" } },
    { id: "square-2", deleted: false, settings: { avatarShape: "square" } },
  ];

  it("returns only non-deleted square users from the requested ids", async function () {
    const { call } = createAvatarShapesHandler(records);
    const body = await call({
      ids: "square-1,circle-1,square-deleted,missing,square-2",
    });
    assert.strictEqual(body.squares.join(","), "square-1,square-2");
  });

  it("dedupes ids and skips the query for empty input", async function () {
    const { call, getQueries } = createAvatarShapesHandler(records);
    assert.strictEqual((await call({ ids: "" })).squares.length, 0);
    assert.strictEqual(getQueries(), 0);

    const body = await call({ ids: "square-1, square-1 ,circle-1" });
    assert.strictEqual(body.squares.join(","), "square-1");
    assert.strictEqual(getQueries(), 1);
  });
});
