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

function validCoreDigest(value) {
  return (
    process.env.FINGERPRINT_CORE_MATCHING === "true" &&
    typeof value === "string" &&
    /^[0-9a-f]{64}$/.test(value)
  );
}

function classifyFingerprintMatch(records, fp) {
  let stableMatch = false;
  const core = validCoreDigest(fp.coreDigest) ? fp.coreDigest : null;
  for (const record of records || []) {
    if (!record || typeof record !== "object" || record.platform !== fp.platform) continue;
    if (record.stable === fp.stable) {
      if ((record.unstable || "") === fp.unstable) return "block";
      stableMatch = true;
      continue;
    }
    // A changed stable hash from a canvas-randomising browser can still be
    // the same device, but only trust the core when the mutable environment
    // matches too; a core-only mismatch must not become a soft restriction.
    if (
      core &&
      fp.unstable &&
      validCoreDigest(record.coreDigest) &&
      record.coreDigest === core &&
      (record.unstable || "") === fp.unstable
    ) {
      return "block";
    }
  }
  return stableMatch ? "restrict" : null;
}

// options.excludeUserId keeps a returning account's own fingerprint record out
// of the evidence: otherwise its temporary game ban would match itself and
// become a permanent ipFlag restriction.
async function checkFingerprintBan(fp, { excludeUserId = null } = {}) {
  const clauses = [{ fingerprints: { $elemMatch: { platform: fp.platform, stable: fp.stable } } }];
  if (validCoreDigest(fp.coreDigest)) {
    clauses.push({ fingerprints: { $elemMatch: { platform: fp.platform, coreDigest: fp.coreDigest } } });
  }
  const users = await models.User.find(clauses.length === 1 ? clauses[0] : { $or: clauses })
    .select("id fingerprints").lean();
  const candidates = excludeUserId ? users.filter((user) => user.id !== excludeUserId) : users;
  if (!candidates.length) return null;

  // Site-ban status comes from the active Ban rows, matching the ban-page
  // sign-in path: users.banned can be stale after expiry or lag behind a newer
  // site ban.
  const now = Date.now();
  const active = { $or: [{ expires: 0 }, { expires: { $gt: now } }] };
  const ids = candidates.map((user) => user.id);
  const [siteBannedIds, gameBannedIds] = await Promise.all([
    models.Ban.distinct("userId", {
      userId: { $in: ids },
      $and: [
        { $or: [{ type: "site" }, { type: "bannedUser" }] },
        active,
      ],
    }),
    models.Ban.distinct("userId", {
      userId: { $in: ids }, type: "game", permissions: "playGame", ...active,
    }),
  ]);
  const siteBanned = new Set(siteBannedIds);
  const gameBanned = new Set(gameBannedIds);

  const siteRecords = candidates.filter((user) => siteBanned.has(user.id)).flatMap((user) => user.fingerprints);
  const siteMatch = classifyFingerprintMatch(siteRecords, fp);
  if (siteMatch === "block") return siteMatch;

  const gameRecords = candidates
    .filter((user) => !siteBanned.has(user.id) && gameBanned.has(user.id))
    .flatMap((user) => user.fingerprints);
  const gameMatch = classifyFingerprintMatch(gameRecords, fp);

  // Without an unstable component, a game-ban match is only a partial match.
  if (gameMatch === "block") return fp.unstable ? "block" : "restrict";
  return siteMatch || gameMatch;
}

module.exports = { normalizeFingerprint, classifyFingerprintMatch, checkFingerprintBan };
