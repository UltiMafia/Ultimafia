const models = require("../db/models");
const { normalizeFingerprint } = require("./fingerprintBan");
const { prepareFingerprint, storeFingerprintRecord } = require("./fingerprintRecords");
const { recordFingerprintDiagnostic } = require("./fingerprintDiagnostics");

// Records the IP and device fingerprint a user was seen with. Used on login,
// sign-up, logout, guest creation and every game join so alt/link detection
// keeps working after the original evidence is removed.
async function recordUserEvidence(userId, options = {}) {
  const { source, ip, fingerprint, rawFingerprint, checks, outcome } = options;
  if (!userId) return null;

  const normalized = normalizeFingerprint(fingerprint || rawFingerprint);
  const cleanIp = typeof ip === "string" && ip.trim().length ? ip.trim() : null;
  const raw = rawFingerprint !== undefined ? rawFingerprint : fingerprint;

  try {
    if (cleanIp) {
      await models.User.updateOne({ id: userId }, { $addToSet: { ip: cleanIp } }).exec();
    }
    if (raw !== undefined || normalized) {
      const prepared = prepareFingerprint(raw !== undefined ? raw : normalized);
      if (prepared) await storeFingerprintRecord(userId, prepared.record);
    }
  } catch (e) {
    // Evidence recording must never break the request that triggered it.
  }

  if (source) {
    await recordFingerprintDiagnostic({
      userId,
      source,
      raw,
      fp: normalized,
      checks,
      outcome,
      ip: cleanIp,
    });
  }

  return { ip: cleanIp, fingerprint: normalized };
}

module.exports = { recordUserEvidence };
