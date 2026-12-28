const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const constants = require("../data/constants");
const schemas = require("../db/schemas");
const errors = require("../lib/errors");

const root = path.join(__dirname, "..");
const userSource = fs.readFileSync(path.join(root, "routes/user.js"), "utf8");
const modSource = fs.readFileSync(path.join(root, "routes/mod.js"), "utf8");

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

function extractRoute(source, method, routePath, nextMethod, nextRoutePath) {
  const start = source.indexOf(`router.${method}("${routePath}"`);
  const end = source.indexOf(`router.${nextMethod}("${nextRoutePath}"`, start);
  assert.ok(start >= 0 && end > start, `${method} ${routePath} route not found`);
  return source.slice(start, end);
}

function query(value, lean = false) {
  return {
    select() {
      return lean ? this : Promise.resolve(value);
    },
    lean() {
      return Promise.resolve(value);
    },
  };
}

function loadRoute(source, context) {
  context.router = {
    post(routePath, handler) {
      this.routePath = routePath;
      this.handler = handler;
    },
  };
  context.logger = {
    error(error) {
      throw error;
    },
    warn(error) {
      throw error;
    },
  };
  context.errors = errors;
  vm.runInNewContext(source, context);
  return context.router.handler;
}

function nameHandler({ currentUser, updateResult }) {
  const updates = [];
  const cacheCalls = [];
  const handler = loadRoute(
    extractRoute(userSource, "post", "/name", "post", "/block"),
    {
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
      constants: { maxUserNameLength: 20 },
    }
  );
  return { handler, updates, cacheCalls };
}

function modLockHandler({ targetExists = true } = {}) {
  const updates = [];
  const actions = [];
  const cacheCalls = [];
  const permissions = [];
  const handler = loadRoute(
    extractRoute(modSource, "post", "/setProfileLock", "get", "/actions"),
    {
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
    }
  );
  return { handler, updates, actions, cacheCalls, permissions };
}

function clientCommands() {
  const source = fs.readFileSync(
    path.join(root, "react_main/src/pages/Policy/Moderation/commands.js"),
    "utf8"
  );
  const start = source.indexOf("export function useModCommands(");
  assert.ok(start >= 0, "client command registry not found");
  const context = {
    useContext: () => ({}),
    SiteInfoContext: {},
    useErrorAlert: () => () => {},
    MaxGroupNameLength: 100,
    MaxCategoryNameLength: 100,
    MaxBoardNameLength: 100,
    MaxBoardDescLength: 100,
    lobbies: [],
  };
  return vm.runInNewContext(
    `(${source.slice(start).replace("export function", "function")})`,
    context
  )({}, () => {}, () => {});
}

describe("profile locks", function () {
  it("stores both locks as opt-in user fields", function () {
    assert.equal(schemas.User.path("nameLocked").defaultValue, false);
    assert.equal(schemas.User.path("avatarLocked").defaultValue, false);
    assert.equal(schemas.User.path("bannerLocked").defaultValue, false);
  });

  it("grants the lock permission to admins and owners, not ordinary moderators", function () {
    assert.equal(constants.allPerms.lockUserProfile, true);
    assert.ok(constants.protectedPerms.includes("lockUserProfile"));
    assert.ok(constants.defaultGroups.Admin.perms.includes("lockUserProfile"));
    assert.equal(constants.defaultGroups.Owner.perms, "*");
    assert.ok(!constants.defaultGroups.Mod.perms.includes("lockUserProfile"));
    assert.ok(!constants.defaultGroups.Liaison.perms.includes("lockUserProfile"));
    const profileCommands = fs.readFileSync(
      path.join(root, "react_main/src/lib/profileModCommands.js"),
      "utf8"
    );
    assert.ok(profileCommands.includes('"lockUserProfile"'));
  });

  it("adds independent name, profile-picture and banner controls to the real command registry", function () {
    const command = clientCommands()["Set Profile Lock"];
    assert.ok(command);
    assert.equal(command.perm, "lockUserProfile");
    assert.deepEqual(
      Array.from(command.args, (arg) => arg.name),
      ["userId", "contentTypes", "locked"]
    );
    assert.deepEqual(
      Array.from(command.args[1].options, (option) => option.value),
      ["name", "avatar", "banner"]
    );
    assert.equal(command.args[1].type, "checkboxes");
    assert.deepEqual(plain(command.args[1].default), [
      "name",
      "avatar",
      "banner",
    ]);
    assert.deepEqual(
      Array.from(command.args[2].options, (option) => option.value),
      ["true", "false"]
    );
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
    const handler = loadRoute(
      extractRoute(userSource, "post", "/avatar", "post", "/avatar/delete"),
      {
        models: {
          User: {
            findOne() {
              return query({ avatarLocked: true }, true);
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
        formidable: function () {
          formConstructed = true;
        },
      }
    );
    const res = makeRes();
    await handler({}, res);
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

    const handler = loadRoute(
      extractRoute(userSource, "post", "/avatar", "post", "/avatar/delete"),
      {
        models: {
          User: {
            findOne() {
              return query({ avatarLocked: false }, true);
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
        formidable: function () {
          this.parseAsync = async () => [
            {},
            { image: { filepath: "/input.png", type: "image/png" } },
          ];
        },
        sharp: sharpMock,
        fs: fsMock,
        process: { env: { UPLOAD_PATH: "/uploads" } },
        removeUserAvatarFiles() {
          filesRemoved = true;
        },
      }
    );
    const res = makeRes();
    await handler({}, res);
    assert.equal(res.statusCode, 403);
    assert.deepEqual(plain(updateFilter), {
      id: "user-1",
      avatarLocked: { $ne: true },
    });
    assert.equal(fileRenamed, false);
    assert.equal(filesRemoved, false);
    assert.equal(recached, false);
  });

  it("blocks banner uploads before parsing the uploaded file", async function () {
    let formConstructed = false;
    const handler = loadRoute(
      extractRoute(userSource, "post", "/banner", "post", "/banner/clear"),
      {
        models: {
          User: {
            findOne() {
              return query({ bannerLocked: true }, true);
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
        formidable: function () {
          formConstructed = true;
        },
      }
    );
    const res = makeRes();
    await handler({}, res);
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
      unlinkSync() {},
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

    const handler = loadRoute(
      extractRoute(userSource, "post", "/banner", "post", "/banner/clear"),
      {
        models: {
          User: {
            findOne() {
              return query({ bannerLocked: false }, true);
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
        formidable: function () {
          this.parseAsync = async () => [
            {},
            { image: { filepath: "/input.png", type: "image/png" } },
          ];
        },
        sharp: sharpMock,
        fs: fsMock,
        process: { env: { UPLOAD_PATH: "/uploads" } },
        removeUserBannerFiles() {
          filesRemoved = true;
        },
      }
    );
    const res = makeRes();
    await handler({}, res);
    assert.equal(res.statusCode, 403);
    assert.deepEqual(plain(updateFilter), {
      id: "user-1",
      bannerLocked: { $ne: true },
    });
    assert.equal(fileRenamed, false);
    assert.equal(filesRemoved, false);
    assert.equal(recached, false);
  });

  it("blocks banner removal with a conditional update and leaves files untouched", async function () {
    let filesRemoved = false;
    let recached = false;
    const handler = loadRoute(
      extractRoute(userSource, "post", "/banner/clear", "post", "/forumBanner"),
      {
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
        removeUserBannerFiles() {
          filesRemoved = true;
        },
      }
    );
    const res = makeRes();
    await handler({}, res);
    assert.equal(res.statusCode, 403);
    assert.equal(filesRemoved, false);
    assert.equal(recached, false);
  });

  it("blocks avatar deletion with a conditional update and leaves files untouched", async function () {
    let filesRemoved = false;
    let recached = false;
    const source = extractRoute(
      userSource,
      "post",
      "/avatar/delete",
      "post",
      "/profileBackground"
    );
    const handler = loadRoute(source, {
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
      removeUserAvatarFiles() {
        filesRemoved = true;
      },
    });
    const res = makeRes();
    await handler({}, res);
    assert.equal(res.statusCode, 403);
    assert.equal(filesRemoved, false);
    assert.equal(recached, false);
  });
});
