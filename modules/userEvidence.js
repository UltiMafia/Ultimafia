const models = require("../db/models");
const { normalizeFingerprint } = require("./fingerprintBan");
const { recordFingerprintDiagnostic } = require("./fingerprintDiagnostics");

// Records the IP and device fingerprint a user was seen with. Used on login,
// sign-up, logout, guest creation and every game join so alt/link detection
// keeps working after the original evidence is removed.
async function recordUserEvidence(userId, options = {}) {
  const { source, ip, fingerprint, rawFingerprint, checks, outcome } = options;
  if (!userId) return null;

  const normalized = normalizeFingerprint(fingerprint || rawFingerprint);
  const cleanIp = typeof ip === "string" && ip.trim().length ? ip.trim() : null;

  const add = {};
  if (cleanIp) add.ip = cleanIp;
  if (normalized) add.fingerprints = normalized;
  if (Object.keys(add).length > 0) {
    try {
      await models.User.updateOne({ id: userId }, { $addToSet: add }).exec();
    } catch (e) {
      // Evidence recording must never break the request that triggered it.
    }
  }

  const raw = rawFingerprint !== undefined ? rawFingerprint : fingerprint;
  if (source && (raw !== undefined || normalized)) {
    await recordFingerprintDiagnostic({ userId, source, raw, fp: normalized, checks, outcome });
  }

  return { ip: cleanIp, fingerprint: normalized };
}

module.exports = { recordUserEvidence };
