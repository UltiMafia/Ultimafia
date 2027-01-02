const assert = require("node:assert/strict");

const constants = require("../data/constants");
const schemas = require("../db/schemas");
const { loadUserRouter, loadModRouter } = require("./helpers/loadRouters");

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function makeRes() {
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

function route(router, method, routePath) {
  const layer = router.stack.find(
    (entry) => entry.route?.path === routePath && entry.route.methods[method]
  );
  assert.ok(layer, `${method} ${routePath} route not found`);
  return layer.route.stack[layer.route.stack.length - 1].handle;
}

function query(value) {
  const chain = {
    select() {
      return chain;
    },
    lean() {
      return Promise.resolve(value);
    },
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    },
  };
  return chain;
}

function nameHandler({ currentUser, updateResult }) {
  const updates = [];
  const cacheCalls = [];
  const router = loadUserRouter({
    models: {
      User: {
        findOne(filter) {
          return query(filter.id ? currentUser : null);
        },
        async ensureAccountIndexes() {},
        updateOne(filter, update) {
          updates.push({ filter, update });
          return { exec: async () => updateResult };
        },
      },
    },
    routeUtils: {
      async verifyLoggedIn() {
        return "user-1";
      },
      async verifyPermission() {
        return true;
      },
      usernameRegex: /^(?!.*[-_]{2})[\w-]*$/,
    },
    redis: {
      async getUserItemsOwned() {
        return { nameChange: 1 };
      },
      async cacheUserInfo(...args) {
        cacheCalls.push(args);
      },
    },
  });
  return { handler: route(router, "post", "/name"), updates, cacheCalls };
}

function modLockHandler({ targetExists = true } = {}) {
  const updates = [];
  const actions = [];
  const cacheCalls = [];
  const permissions = [];
  const router = loadModRouter({
    models: {
      User: {
        findOne() {
          return query(targetExists ? { _id: "target-db-id" } : null);
        },
        updateOne(filter, update) {
          updates.push({ filter, update });
          return { exec: async () => ({ matchedCount: 1 }) };
        },
      },
    },
    routeUtils: {
      async verifyLoggedIn() {
        return "admin-1";
      },
      async verifyPermission(res, userId, permission) {
        permissions.push({ userId, permission });
        return true;
      },
      async createModAction(...args) {
        actions.push(args);
      },
    },
    redis: {
      async cacheUserInfo(...args) {
        cacheCalls.push(args);
      },
    },
  });
  return {
    handler: route(router, "post", "/setProfileLock"),
    updates,
    actions,
    cacheCalls,
    permissions,
  };
}

describe("profile locks", function () {
  it("stores both locks as opt-in user fields", function () {
    assert.equal(schemas.User.path("nameLocked").defaultValue, false);
    assert.equal(schemas.User.path("avatarLocked").defaultValue, false);
    assert.equal(schemas.User.path("bannerLocked").defaultValue, false);
  });

  it("grants the lock permission to admins and owners, not ordinary moderators", async function () {
    assert.equal(constants.allPerms.lockUserProfile, true);
    assert.ok(constants.protectedPerms.includes("lockUserProfile"));
    assert.ok(constants.defaultGroups.Admin.perms.includes("lockUserProfile"));
    assert.equal(constants.defaultGroups.Owner.perms, "*");
    assert.ok(!constants.defaultGroups.Mod.perms.includes("lockUserProfile"));
    assert.ok(!constants.defaultGroups.Liaison.perms.includes("lockUserProfile"));
    const { PROFILE_MOD_COMMAND_PERMS } = await import(
      "../react_main/src/lib/profileModCommands.js"
    );
    assert.ok(PROFILE_MOD_COMMAND_PERMS.includes("lockUserProfile"));
  });

  it("sets and clears each lock with permission checks, recaching and a mod-log entry", async function () {
    const { handler, updates, actions, cacheCalls, permissions } = modLockHandler();

    const lockAllRes = makeRes();
    await handler(
      {
        body: {
          userId: "target-1",
          contentTypes: ["name", "avatar", "banner"],
          locked: "true",
        },
      },
      lockAllRes
    );
    assert.deepEqual(plain(lockAllRes.body), {
      contentTypes: ["name", "avatar", "banner"],
      locked: true,
    });
    assert.deepEqual(plain(updates[0]), {
      filter: { id: "target-1" },
      update: {
        $set: { nameLocked: true, avatarLocked: true, bannerLocked: true },
      },
    });

    const unlockAvatarRes = makeRes();
    await handler(
      { body: { userId: "target-1", contentTypes: ["avatar"], locked: false } },
      unlockAvatarRes
    );
    assert.deepEqual(plain(unlockAvatarRes.body), {
      contentTypes: ["avatar"],
      locked: false,
    });
    assert.deepEqual(plain(updates[1].update), { $set: { avatarLocked: false } });
    assert.deepEqual(permissions, [
      { userId: "admin-1", permission: "lockUserProfile" },
      { userId: "admin-1", permission: "lockUserProfile" },
    ]);
    assert.deepEqual(cacheCalls, [["target-1", true], ["target-1", true]]);
    assert.deepEqual(plain(actions), [
      [
        "admin-1",
        "Set Profile Lock",
        ["target-1", "name,avatar,banner", "locked"],
      ],
      ["admin-1", "Set Profile Lock", ["target-1", "avatar", "unlocked"]],
    ]);
  });

  it("rejects invalid lock requests before writing", async function () {
    const { handler, updates, actions } = modLockHandler();
    const res = makeRes();
    await handler(
      { body: { userId: "target-1", contentTypes: ["bio"], locked: true } },
      res
    );
    assert.equal(res.statusCode, 400);
    assert.equal(updates.length, 0);
    assert.equal(actions.length, 0);
  });

  it("rejects an empty content selection before writing", async function () {
    const { handler, updates, actions } = modLockHandler();
    const res = makeRes();
    await handler(
      { body: { userId: "target-1", contentTypes: [], locked: true } },
      res
    );
    assert.equal(res.statusCode, 400);
    assert.equal(updates.length, 0);
    assert.equal(actions.length, 0);
  });

  it("returns 404 when the lock target does not exist", async function () {
    const { handler, updates } = modLockHandler({ targetExists: false });
    const res = makeRes();
    await handler(
      { body: { userId: "missing", contentTypes: ["name"], locked: true } },
      res
    );
    assert.equal(res.statusCode, 404);
    assert.equal(updates.length, 0);
  });

  it("blocks a locked username before validating or spending a name change", async function () {
    const { handler, updates, cacheCalls } = nameHandler({
      currentUser: { name: "LockedName", nameLocked: true },
      updateResult: { matchedCount: 1 },
    });
    const res = makeRes();
    await handler({ body: { name: "NewName" } }, res);
    assert.equal(res.statusCode, 403);
    assert.match(res.body, /username is locked by a moderator/);
    assert.equal(updates.length, 0);
    assert.equal(cacheCalls.length, 0);
  });

  it("uses a conditional username update so a concurrent lock cannot be bypassed", async function () {
    const { handler, updates, cacheCalls } = nameHandler({
      currentUser: { name: "OldName", nameLocked: false },
      updateResult: { matchedCount: 0 },
    });
    const res = makeRes();
    await handler({ body: { name: "NewName" } }, res);
    assert.equal(res.statusCode, 403);
    assert.deepEqual(plain(updates[0].filter), {
      id: "user-1",
      nameLocked: { $ne: true },
    });
    assert.equal(cacheCalls.length, 0);
  });

  it("blocks avatar uploads before parsing the uploaded file", async function () {
    let formConstructed = false;
    const router = loadUserRouter({
      models: {
        User: {
          findOne() {
            return query({ avatarLocked: true });
          },
        },
      },
      routeUtils: {
        async verifyLoggedIn() {
          return "user-1";
        },
      },
      redis: {
        async getUserItemsOwned() {
          return {};
        },
      },
      dependencies: {
        formidable: function () {
          formConstructed = true;
        },
      },
    });
    const res = makeRes();
    await route(router, "post", "/avatar")({}, res);
    assert.equal(res.statusCode, 403);
    assert.match(res.body, /profile picture is locked by a moderator/);
    assert.equal(formConstructed, false);
  });

  it("rechecks the avatar lock before replacing any uploaded files", async function () {
    let fileRenamed = false;
    let filesRemoved = false;
    let recached = false;
    let updateFilter;
    const fsMock = {
      existsSync() {
        return true;
      },
      readFileSync() {
        return Buffer.from("image");
      },
      renameSync() {
        fileRenamed = true;
      },
      unlinkSync() {},
      copyFileSync() {},
    };
    const sharpMock = function () {
      return {
        async metadata() {
          return { pages: 1, width: 100, height: 100, format: "png" };
        },
        webp() {
          return this;
        },
        resize() {
          return this;
        },
        async toFile() {},
      };
    };
    sharpMock.kernel = { lanczos3: "lanczos3" };
    function Form() {
      this.parseAsync = async () => [
        {},
        { image: { filepath: "/input.png", type: "image/png" } },
      ];
    }
    const router = loadUserRouter({
      models: {
        User: {
          findOne() {
            return query({ avatarLocked: false });
          },
          updateOne(filter) {
            updateFilter = filter;
            return { exec: async () => ({ matchedCount: 0 }) };
          },
        },
      },
      routeUtils: {
        async verifyLoggedIn() {
          return "user-1";
        },
      },
      redis: {
        async getUserItemsOwned() {
          return {};
        },
        async cacheUserInfo() {
          recached = true;
        },
      },
      dependencies: {
        formidable: Form,
        sharp: sharpMock,
        fs: fsMock,
        "../lib/Utils": {
          removeAvatarVariantFiles() {
            filesRemoved = true;
          },
        },
      },
    });
    const oldUpload = process.env.UPLOAD_PATH;
    process.env.UPLOAD_PATH = "/uploads";
    try {
      const res = makeRes();
      await route(router, "post", "/avatar")({}, res);
      assert.equal(res.statusCode, 403);
      assert.deepEqual(plain(updateFilter), {
        id: "user-1",
        avatarLocked: { $ne: true },
      });
      assert.equal(fileRenamed, false);
      assert.equal(filesRemoved, false);
      assert.equal(recached, false);
    } finally {
      if (oldUpload === undefined) delete process.env.UPLOAD_PATH;
      else process.env.UPLOAD_PATH = oldUpload;
    }
  });

  it("blocks banner uploads before parsing the uploaded file", async function () {
    let formConstructed = false;
    const router = loadUserRouter({
      models: {
        User: {
          findOne() {
            return query({ bannerLocked: true });
          },
        },
      },
      routeUtils: {
        async verifyLoggedIn() {
          return "user-1";
        },
      },
      redis: {
        async getUserItemsOwned() {
          return {};
        },
      },
      dependencies: {
        formidable: function () {
          formConstructed = true;
        },
      },
    });
    const res = makeRes();
    await route(router, "post", "/banner")({}, res);
    assert.equal(res.statusCode, 403);
    assert.match(res.body, /profile banner is locked by a moderator/);
    assert.equal(formConstructed, false);
  });

  it("rechecks the banner lock before replacing any uploaded files", async function () {
    let fileRenamed = false;
    let filesRemoved = false;
    let recached = false;
    let updateFilter;
    const fsMock = {
      existsSync() {
        return true;
      },
      readFileSync() {
        return Buffer.from("image");
      },
      renameSync() {
        fileRenamed = true;
      },
      unlinkSync(file) {
        if (!String(file).endsWith(".tmp")) filesRemoved = true;
      },
    };
    const sharpMock = function () {
      return {
        async metadata() {
          return { pages: 1, width: 900, height: 300, format: "png" };
        },
        webp() {
          return this;
        },
        resize() {
          return this;
        },
        async toFile() {},
      };
    };
    sharpMock.kernel = { lanczos3: "lanczos3" };
    function Form() {
      this.parseAsync = async () => [
        {},
        { image: { filepath: "/input.png", type: "image/png" } },
      ];
    }
    const router = loadUserRouter({
      models: {
        User: {
          findOne() {
            return query({ bannerLocked: false });
          },
          updateOne(filter) {
            updateFilter = filter;
            return { exec: async () => ({ matchedCount: 0 }) };
          },
        },
      },
      routeUtils: {
        async verifyLoggedIn() {
          return "user-1";
        },
      },
      redis: {
        async getUserItemsOwned() {
          return { customProfile: 1 };
        },
        async cacheUserInfo() {
          recached = true;
        },
      },
      dependencies: {
        formidable: Form,
        sharp: sharpMock,
        fs: fsMock,
      },
    });
    const oldUpload = process.env.UPLOAD_PATH;
    process.env.UPLOAD_PATH = "/uploads";
    try {
      const res = makeRes();
      await route(router, "post", "/banner")({}, res);
      assert.equal(res.statusCode, 403);
      assert.deepEqual(plain(updateFilter), {
        id: "user-1",
        bannerLocked: { $ne: true },
      });
      assert.equal(fileRenamed, false);
      assert.equal(filesRemoved, false);
      assert.equal(recached, false);
    } finally {
      if (oldUpload === undefined) delete process.env.UPLOAD_PATH;
      else process.env.UPLOAD_PATH = oldUpload;
    }
  });

  it("blocks banner removal with a conditional update and leaves files untouched", async function () {
    let filesRemoved = false;
    let recached = false;
    const fsMock = {
      existsSync() {
        return true;
      },
      unlinkSync() {
        filesRemoved = true;
      },
    };
    const router = loadUserRouter({
      models: {
        User: {
          updateOne(filter) {
            assert.deepEqual(plain(filter), {
              id: "user-1",
              bannerLocked: { $ne: true },
            });
            return { exec: async () => ({ matchedCount: 0 }) };
          },
        },
      },
      routeUtils: {
        async verifyLoggedIn() {
          return "user-1";
        },
      },
      redis: {
        async cacheUserInfo() {
          recached = true;
        },
      },
      dependencies: { fs: fsMock },
    });
    const res = makeRes();
    await route(router, "post", "/banner/clear")({}, res);
    assert.equal(res.statusCode, 403);
    assert.equal(filesRemoved, false);
    assert.equal(recached, false);
  });

  it("blocks avatar deletion with a conditional update and leaves files untouched", async function () {
    let filesRemoved = false;
    let recached = false;
    const router = loadUserRouter({
      models: {
        User: {
          updateOne(filter) {
            assert.deepEqual(plain(filter), {
              id: "user-1",
              avatarLocked: { $ne: true },
            });
            return { exec: async () => ({ matchedCount: 0 }) };
          },
        },
      },
      routeUtils: {
        async verifyLoggedIn() {
          return "user-1";
        },
      },
      redis: {
        async cacheUserInfo() {
          recached = true;
        },
      },
      dependencies: {
        "../lib/Utils": {
          removeAvatarVariantFiles() {
            filesRemoved = true;
          },
        },
      },
    });
    const res = makeRes();
    await route(router, "post", "/avatar/delete")({}, res);
    assert.equal(res.statusCode, 403);
    assert.equal(filesRemoved, false);
    assert.equal(recached, false);
  });
});
