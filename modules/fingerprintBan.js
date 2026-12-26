const models = require("../db/models");
const { getUnlinkedAccountIds } = require("./accountUnlink");

function normalizeFingerprint(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { platform, stable, unstable } = raw;
  if (typeof platform !== "string" || typeof stable !== "string") return null;
  if (unstable != null && typeof unstable !== "string") return null;
  const values = { platform: platform.trim(), stable: stable.trim(), unstable: unstable == null ? "" : unstable.trim() };
  if (!values.platform || !values.stable || values.platform.length > 32 || values.stable.length > 128 || values.unstable.length > 128) return null;
  return values;
}

function validRestrictDigest(value) {
  return typeof value === "string" && /^v1:[0-9a-f]{64}$/.test(value);
}

function classifyFingerprintMatch(records, fp, restrictDigest) {
  let restrictMatch = false;
  const digest = validRestrictDigest(restrictDigest) ? restrictDigest : null;
  for (const record of records || []) {
    if (!record || record.platform !== fp.platform) continue;
    // Exact matches require a non-empty unstable component on both sides.
    if (fp.unstable && record.stable === fp.stable && (record.unstable || "") === fp.unstable) {
      return "block";
    }
    if (digest && record.restrictDigest === digest) restrictMatch = true;
  }
  return restrictMatch ? "restrict" : null;
}

async function checkFingerprintBan(fp, restrictDigest, userId) {
  const digest = validRestrictDigest(restrictDigest) ? restrictDigest : null;
  const clauses = [{ fingerprints: { $elemMatch: { platform: fp.platform, stable: fp.stable } } }];
  if (digest) clauses.push({ fingerprints: { $elemMatch: { platform: fp.platform, restrictDigest: digest } } });
  const excludedIds = await getUnlinkedAccountIds(userId);
  const users = await models.User.find({
    $or: clauses,
    ...(excludedIds.length ? { id: { $nin: excludedIds } } : {}),
  })
    .select("id banned fingerprints").lean();

  const siteRecords = users.filter((user) => user.banned).flatMap((user) => user.fingerprints);
  const siteMatch = classifyFingerprintMatch(siteRecords, fp, digest);
  if (siteMatch === "block") return siteMatch;

  const gameCandidates = users.filter((user) => !user.banned);
  if (gameCandidates.length) {
    const gameBans = await models.Ban.distinct("userId", {
      userId: { $in: gameCandidates.map((user) => user.id) },
      type: "game",
      permissions: "playGame",
      $or: [{ expires: 0 }, { expires: { $gt: Date.now() } }],
    });
    const gameBannedIds = new Set(gameBans);
    const gameRecords = gameCandidates.filter((user) => gameBannedIds.has(user.id)).flatMap((user) => user.fingerprints);
    const gameMatch = classifyFingerprintMatch(gameRecords, fp, digest);
    if (gameMatch === "block") return gameMatch;
    if (gameMatch === "restrict") return "restrict";
  }
  return siteMatch === "restrict" ? "restrict" : null;
}

module.exports = { normalizeFingerprint, classifyFingerprintMatch, checkFingerprintBan };
