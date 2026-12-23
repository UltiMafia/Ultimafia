const express = require("express");
const shortid = require("shortid");
const models = require("../db/models");
const { maxOwnedBounceMaps } = require("../data/constants");
const { verifyLoggedIn } = require("./utils");
const { getSavedMap, withCreator } = require("../modules/bounceMap");
const { decodeMapCode, encodeMapCode, isSavedMapId, MAX_MAP_CODE_LENGTH, BOUNCE_MAP_PAGE_SIZE, DEFAULT_MAP_IDS } = require("../shared/bounceMaps");
const errors = require("../lib/errors");
const logger = require("../modules/logging")(".");
const router = express.Router();
const pageSize = BOUNCE_MAP_PAGE_SIZE;

function handle(handler) {
  return async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const userId = await verifyLoggedIn(req, true);
      await handler(req, res, userId);
    } catch (error) {
      logger.error(error);
      errors.serverError(res, "Could not access Bounce maps. Please try again.");
    }
  };
}

async function getCreator(userId) {
  if (!userId) return null;
  return models.User.findOne({ id: userId, deleted: false }).select("id name").lean();
}

async function attachVotes(entries, userId) {
  if (!entries?.length) return entries;
  const ids = entries.map((entry) => entry.id);
  const [ratings, votes] = await Promise.all([
    models.BounceMapVote.find({ id: { $in: ids } })
      .select("id voteCount upVotes downVotes -_id").lean(),
    userId
      ? models.ForumVote.find({ voter: userId, item: { $in: ids } })
        .select("item direction -_id").lean()
      : [],
  ]);
  const ratingById = new Map((ratings || []).map((item) => [item.id, item]));
  const voteById = new Map((votes || []).map((item) => [item.item, item.direction]));
  for (const entry of entries) {
    const rating = ratingById.get(entry.id);
    entry.voteCount = rating?.voteCount ?? 0;
    entry.upVotes = rating?.upVotes ?? 0;
    entry.downVotes = rating?.downVotes ?? 0;
    entry.vote = voteById.get(entry.id) ?? 0;
  }
  return entries;
}

router.get("/ratings", handle(async (req, res, userId) => {
  const ids = String(req.query.ids || "").split(",").map((id) => id.trim())
    .filter((id, index, list) => id && list.indexOf(id) === index)
    .slice(0, 60);
  const entries = ids.map((id) => ({ id }));
  await attachVotes(entries, userId);
  const result = {};
  for (const entry of entries) {
    result[entry.id] = {
      voteCount: entry.voteCount,
      upVotes: entry.upVotes,
      downVotes: entry.downVotes,
      vote: entry.vote,
    };
  }
  res.json(result);
}));

router.get("/list", handle(async (req, res, userId) => {
  const mine = req.query.scope === "mine";
  const creator = mine ? await getCreator(userId) : null;
  if (mine && !creator) return errors.unauthorized(res, "Sign in to view your maps.");
  const filter = mine ? { creator: creator._id } : { listed: true };
  const query = String(req.query.q || "").trim().slice(0, 80);
  if (query) {
    const search = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$or = [{ name: search }, { description: search }, { id: query }];
  }
  const total = await models.BounceMap.countDocuments(filter);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(req.query.page)) || 1));
  const maps = await withCreator(models.BounceMap.find(filter)
    .sort({ updated: -1, id: 1 }).skip((page - 1) * pageSize).limit(pageSize));
  await attachVotes(maps, userId);
  res.json({ maps, pages, page, total, limit: maxOwnedBounceMaps });
}));

router.get("/:id", handle(async (req, res, userId) => {
  const entry = await getSavedMap(req.params.id, userId);
  if (!entry) return errors.notFound(res, "That map is private or no longer available.");
  await attachVotes([entry], userId);
  res.json(entry);
}));

async function ownedRevision(res, creator, id, revision) {
  if (!isSavedMapId(id) || !Number.isSafeInteger(revision)) {
    errors.badRequest(res, "A saved map and revision are required.");
    return;
  }
  const map = await models.BounceMap.findOne({ id }).select("creator").lean();
  if (!map) {
    errors.notFound(res, "That map no longer exists.");
    return;
  }
  if (!map.creator.equals(creator._id)) {
    errors.forbidden(res, "Only the creator can change this map.");
    return;
  }
  return { id, creator: creator._id, revision };
}

const changed = (res) => errors.conflict(res,
  "This map changed elsewhere. Reload the saved map or save your changes as a copy.");

// Two tabs can save at the same time. The unique (creator, slot) index
// enforces the account limit even if both requests see the same free slot.
async function createMap(creator, fields) {
  await models.BounceMap.init();
  const used = new Set(await models.BounceMap.distinct("slot", { creator }));
  for (let slot = 0; slot < maxOwnedBounceMaps; slot++) {
    if (used.has(slot)) continue;
    try {
      return await models.BounceMap.create({
        ...fields, id: `map-${shortid.generate()}`, creator, slot,
      });
    } catch (error) {
      if (error.code !== 11000 || !error.keyPattern?.slot) throw error;
    }
  }
}

router.post("/create", handle(async (req, res, userId) => {
  const creator = await getCreator(userId);
  if (!creator) return errors.unauthorized(res, "Sign in to save a map.");
  const { id, revision, code, listed } = req.body || {};
  if (typeof listed !== "boolean") return errors.badRequest(res, "Choose whether the map is public.");
  const result = decodeMapCode(code);
  if (!result.ok) return errors.unprocessable(res, result.error);
  // Neither an embedded author nor a bundled/template id conveys ownership.
  const { id: sourceId, ...map } = result.map;
  map.author = creator.name;
  const fields = {
    name: map.name, description: map.description, listed,
    code: encodeMapCode(map), updated: Date.now(),
  };
  if (fields.code.length > MAX_MAP_CODE_LENGTH) {
    return errors.unprocessable(res, "Map code is too large. Remove some shapes or vertices.");
  }
  let saved;
  if (id !== undefined) {
    const filter = await ownedRevision(res, creator, id, revision);
    if (!filter) return;
    saved = await models.BounceMap.findOneAndUpdate(filter,
      { $set: fields, $inc: { revision: 1 } }, { new: true });
    if (!saved) return changed(res);
  } else {
    saved = await createMap(creator._id, fields);
    if (!saved) {
      return errors.conflict(res, `You can save up to ${maxOwnedBounceMaps} maps. Delete a map to make room.`);
    }
  }
  res.json({ ...fields, id: saved.id, revision: saved.revision,
    creator: { id: creator.id, name: creator.name } });
}));

router.post("/delete", handle(async (req, res, userId) => {
  const creator = await getCreator(userId);
  if (!creator) return errors.unauthorized(res, "Sign in to delete a map.");
  const { id, revision } = req.body || {};
  const filter = await ownedRevision(res, creator, id, revision);
  if (!filter) return;
  const result = await models.BounceMap.deleteOne(filter);
  if (!result.deletedCount) return changed(res);
  res.json({ id });
}));

module.exports = router;
