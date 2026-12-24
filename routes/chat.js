const express = require("express");
const routeUtils = require("./utils");
const redis = require("../modules/redis");
const constants = require("../data/constants");
const models = require("../db/models");
const shortid = require("shortid");
const logger = require("../modules/logging")(".");
const errors = require("../lib/errors");
const dmGate = require("../modules/dmGate");
const router = express.Router();

router.get("/connect", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req, true);

    if (!userId) {
      res.send("");
      return;
    }

    var token = await redis.createAuthToken(userId);
    res.send(token);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Failed to load chat. Please refresh and try again.");
  }
});

// Whether the signed-in user may use DMs right now (see modules/dmGate.js),
// plus how many DM conversations have unread messages (for the header badge
// while the DM window is closed).
// { locked: false, unreadChannels } or
// { locked: true, gameId, message, unreadChannels }. The chat server enforces
// the same rule; this only lets clients show the locked state.
router.get("/dmAccess", async function (req, res) {
  res.set("Cache-Control", "no-store");
  try {
    var userId = await routeUtils.verifyLoggedIn(req, true);
    if (!userId) {
      res.send({ locked: false, unreadChannels: 0 });
      return;
    }
    var access = await dmGate.getDmAccess(userId);
    var unread = await models.Notification.distinct("channelId", {
      user: userId,
      isChat: true,
    });
    // DM channel ids are md5 hashes (32 chars); rooms use short ids.
    var unreadChannels = unread.filter((id) => id && id.length === 32).length;
    res.send({ ...access, unreadChannels });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Failed to check direct message access.");
  }
});

router.post("/room", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var perm = "createRoom";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    var name = routeUtils
      .strParseAlphaNum(req.body.name)
      .slice(0, constants.maxChannelNameLength);
    var position = Number(req.body.position) || 0;
    var rank = Number(req.body.rank) || 0;

    var existingChannel = await models.ChatChannel.findOne({
      name: new RegExp(`^${name}$`, "i"),
      public: true,
    }).select("_id");

    if (existingChannel) {
      errors.conflict(res, "A room with this name already exists.");
      return;
    }

    var room = new models.ChatChannel({
      id: shortid.generate(),
      name,
      position,
      rank,
      public: true,
      lastMessageDate: Date.now(),
    });
    room.save();

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Error creating room. Please try again.");
  }
});

router.post("/room/delete", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var name = routeUtils.strParseAlphaNum(req.body.name);
    var perm = "deleteRoom";

    var channel = await models.ChatChannel.findOne({
      name: new RegExp(`^${name}$`, "i"),
      public: true,
    }).select("id rank");

    if (!channel) {
      errors.notFound(res, "Room not found.");
      return;
    }

    if (!(await routeUtils.verifyPermission(res, userId, perm, channel.rank)))
      return;

    await models.ChatChannel.deleteOne({ id: channel.id }).exec();
    await models.ChatMessage.deleteMany({ channel: channel.id }).exec();

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Error deleting room. Please try again.");
  }
});

module.exports = router;
