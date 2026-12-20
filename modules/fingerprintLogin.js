const models = require("../db/models");
const { recordFingerprintDiagnostic } = require("./fingerprintDiagnostics");
const { normalizeFingerprint } = require("./fingerprintBan");

async function recordLoginFingerprint(userId, rawFingerprint) {
  const fingerprint = normalizeFingerprint(rawFingerprint);
  if (!fingerprint) return null;
  await models.User.updateOne(
    { id: userId },
    { $addToSet: { fingerprints: fingerprint } }
  );
  await recordFingerprintDiagnostic({ userId, source: "login", raw: rawFingerprint, fp: fingerprint });
  return fingerprint;
}

module.exports = { recordLoginFingerprint };
