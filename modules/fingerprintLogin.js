const { normalizeFingerprint } = require("./fingerprintBan");
const {
  prepareFingerprint,
  recordFromPrepared,
  storeFingerprintRecord,
} = require("./fingerprintRecords");
const { recordFingerprintDiagnostic } = require("./fingerprintDiagnostics");

async function recordLoginFingerprint(userId, rawFingerprint, diagnostic) {
  const prepared = prepareFingerprint(rawFingerprint);
  const fingerprint = prepared?.fingerprint || normalizeFingerprint(rawFingerprint);
  if (!fingerprint) {
    await recordFingerprintDiagnostic({
      userId,
      source: "login",
      raw: rawFingerprint,
      fp: null,
      diagnostic,
    });
    return null;
  }
  const restrictDigest = prepared?.restrictDigest || diagnostic?.restrictDigest || null;
  await storeFingerprintRecord(userId, recordFromPrepared(fingerprint, restrictDigest));
  await recordFingerprintDiagnostic({
    userId,
    source: "login",
    raw: rawFingerprint,
    fp: fingerprint,
    diagnostic,
  });
  return fingerprint;
}

module.exports = { recordLoginFingerprint };
