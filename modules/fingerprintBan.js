const models = require("../db/models");

function normalizeFingerprint(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { platform, stable, unstable } = raw;
  if (typeof platform !== "string" || typeof stable !== "string") return null;
  if (unstable != null && typeof unstable !== "string") return null;
  const values = { platform: platform.trim(), stable: stable.trim(), unstable: unstable == null ? "" : unstable.trim() };
  if (!values.platform || !values.stable || values.platform.length > 32 || values.stable.length > 128 || values.unstable.length > 128) return null;
  return values;
}

function classifyFingerprintMatch(records, fp) {
  let stableMatch = false;
  for (const record of records || []) {
    if (record.platform !== fp.platform || record.stable !== fp.stable) continue;
    if ((record.unstable || "") === fp.unstable) return "block";
    stableMatch = true;
  }
  return stableMatch ? "restrict" : null;
}

async function checkFingerprintBan(fp) {
  const users = await models.User.find({
    fingerprints: { $elemMatch: { platform: fp.platform, stable: fp.stable } },
  }).select("id banned fingerprints").lean();
  const siteRecords = users.filter((user) => user.banned).flatMap((user) => user.fingerprints);
  const siteMatch = classifyFingerprintMatch(siteRecords, fp);
  if (siteMatch === "block") return siteMatch;

  const gameCandidates = users.filter((user) => !user.banned);
  if (!gameCandidates.length) return siteMatch;

  const gameBans = await models.Ban.distinct("userId", {
    userId: { $in: gameCandidates.map((user) => user.id) },
    type: "game",
    permissions: "playGame",
    $or: [{ expires: 0 }, { expires: { $gt: Date.now() } }],
  });
  const gameBannedIds = new Set(gameBans);
  const gameRecords = gameCandidates.filter((user) => gameBannedIds.has(user.id)).flatMap((user) => user.fingerprints);
  const gameMatch = classifyFingerprintMatch(gameRecords, fp);

  // Without an unstable component, a game-ban match is only a partial match.
  if (gameMatch === "block") return fp.unstable ? "block" : "restrict";
  return siteMatch || gameMatch;
}

module.exports = { normalizeFingerprint, classifyFingerprintMatch, checkFingerprintBan };
