const express = require("express");
const crypto = require("crypto");
const models = require("../db/models");
const routeUtils = require("./utils");
const publicModLog = require("../modules/publicModLog");
const logger = require("../modules/logging")(".");
const errors = require("../lib/errors");
const router = express.Router();

// Lightweight ETag fingerprint. Each endpoint samples one indexed "latest"
// lookup per source collection, hashes them together with the query params,
// and short-circuits with 304 when the client already has fresh data. The
// sample queries are cheap (single indexed findOne) so the fingerprint pays
// for itself by skipping the heavy aggregations downstream.
const latestId = (Model) =>
  Model.findOne({})
    .sort({ _id: -1 })
    .select("_id")
    .lean()
    .then((d) => (d ? String(d._id) : null));
const latestField = (Model, field, filter = {}) =>
  Model.findOne(filter)
    .sort({ [field]: -1 })
    .select(field)
    .lean()
    .then((d) => (d && d[field] != null ? String(d[field]) : null));

function makeEtag(obj) {
  const h = crypto.createHash("sha1").update(JSON.stringify(obj)).digest("hex");
  return `W/"${h.slice(0, 20)}"`;
}

function respondFresh(req, res, etag) {
  res.set("ETag", etag);
  res.set("Cache-Control", "private, no-cache");
  if (req.fresh) {
    res.status(304).end();
    return true;
  }
  return false;
}

const WINDOWS = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

// Bump when what the public can see in moderation activity changes so clients
// cannot revalidate a cached body from the previous visibility policy.
const PUBLIC_ACTIVITY_POLICY_VERSION = 4;

function parseWindow(req) {
  const w = String(req.query.window || "24h");
  return WINDOWS[w] ? { key: w, ms: WINDOWS[w] } : { key: "24h", ms: WINDOWS["24h"] };
}

async function guard(req, res) {
  const userId = await routeUtils.verifyLoggedIn(req);
  if (!userId) return null;
  return userId;
}

// -----------------------------------------------------------------------------
// GET /summary — top-line counters
// -----------------------------------------------------------------------------
router.get("/summary", async function (req, res) {
  try {
    if (!(await guard(req, res))) return;

    const { key: windowKey, ms } = parseWindow(req);

    const [
      fpGame,
      fpUserJoined,
      fpComment,
      fpThread,
      fpSetupVer,
      fpReport,
      fpModAction,
    ] = await Promise.all([
      latestId(models.Game),
      latestField(models.User, "joined"),
      latestField(models.Comment, "date"),
      latestField(models.ForumThread, "postDate"),
      latestId(models.SetupVersion),
      latestField(models.Report, "createdAt"),
      latestField(models.ModAction, "date", { name: { $in: publicModLog.publicStoredNames() } }),
    ]);
    const etag = makeEtag({
      r: "summary",
      v: PUBLIC_ACTIVITY_POLICY_VERSION,
      w: windowKey,
      fpGame,
      fpUserJoined,
      fpComment,
      fpThread,
      fpSetupVer,
      fpReport,
      fpModAction,
    });
    if (respondFresh(req, res, etag)) return;

    const now = Date.now();
    const cutoff = now - ms;
    const cutoffDate = new Date(cutoff);

    const [
      gamesHosted,
      dau,
      newSignups,
      commentsCreated,
      threadsCreated,
      setupsEdited,
      reportsFiled,
      modActionsTaken,
    ] = await Promise.all([
      models.Game.countDocuments({ startTime: { $gte: cutoff } }),
      // DAU is the classic "active since cutoff" — uses lastActive
      models.User.countDocuments({ lastActive: { $gte: cutoff } }),
      models.User.countDocuments({ joined: { $gte: cutoff } }),
      models.Comment.countDocuments({
        date: { $gte: cutoff },
        deleted: { $ne: true },
      }),
      models.ForumThread.countDocuments({
        postDate: { $gte: cutoff },
        deleted: { $ne: true },
      }),
      models.SetupVersion.countDocuments({ timestamp: { $gte: cutoffDate } }),
      models.Report.countDocuments({ createdAt: { $gte: cutoff } }),
      models.ModAction.countDocuments({ date: { $gte: cutoff }, name: { $in: publicModLog.publicStoredNames() } }),
    ]);

    res.status(200).send({
      gamesHosted,
      dau,
      newSignups,
      commentsCreated,
      threadsCreated,
      setupsEdited,
      reportsFiled,
      modActionsTaken,
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load site activity summary. Please refresh and try again.");
  }
});

// -----------------------------------------------------------------------------
// GET /games — chart data (ranked/unranked, game types, top setups)
// -----------------------------------------------------------------------------
router.get("/games", async function (req, res) {
  try {
    if (!(await guard(req, res))) return;

    const { key: windowKey, ms } = parseWindow(req);

    const fpGame = await latestId(models.Game);
    const etag = makeEtag({ r: "games", w: windowKey, fpGame });
    if (respondFresh(req, res, etag)) return;

    const cutoff = Date.now() - ms;

    const [mafiaAgg, typeAgg, topSetupsAgg] = await Promise.all([
      // Mafia games split into competitive / ranked / unranked. Competitive
      // takes precedence over ranked since a comp game is also ranked.
      models.Game.aggregate([
        { $match: { startTime: { $gte: cutoff }, type: "Mafia" } },
        {
          $group: {
            _id: {
              $cond: [
                { $eq: ["$competitive", true] },
                "competitive",
                {
                  $cond: [
                    { $eq: ["$ranked", true] },
                    "ranked",
                    "unranked",
                  ],
                },
              ],
            },
            count: { $sum: 1 },
          },
        },
      ]),
      models.Game.aggregate([
        { $match: { startTime: { $gte: cutoff } } },
        { $group: { _id: "$type", count: { $sum: 1 } } },
      ]),
      models.Game.aggregate([
        { $match: { startTime: { $gte: cutoff } } },
        { $group: { _id: "$setup", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 10 },
        {
          $lookup: {
            from: "setups",
            localField: "_id",
            foreignField: "_id",
            as: "setup",
          },
        },
        { $unwind: "$setup" },
        {
          $project: {
            _id: 0,
            setupId: "$setup.id",
            name: "$setup.name",
            count: 1,
          },
        },
      ]),
    ]);

    res.status(200).send({
      mafiaGames: mafiaAgg.map((r) => ({ label: r._id, count: r.count })),
      gameTypes: typeAgg.map((r) => ({ label: r._id || "Unknown", count: r.count })),
      topSetups: topSetupsAgg,
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load game activity. Please refresh and try again.");
  }
});

// Unknown activity URLs must not fall through to the app's HTML handler.
router.use((req, res) => res.sendStatus(404));

module.exports = router;
