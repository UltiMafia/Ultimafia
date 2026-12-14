const models = require("../db/models");
const { inspectComponents, recordFingerprintDiagnostic } = require("./fingerprintDiagnostics");
const { normalizeFingerprint } = require("./fingerprintBan");

async function recordLoginFingerprint(userId, rawFingerprint, diagnostic = {}) {
  const fingerprint = normalizeFingerprint(rawFingerprint);
  let coreDigest = null;
  if (fingerprint) {
    const inspected = inspectComponents(rawFingerprint?.components, fingerprint);
    if (inspected.componentStatus === "verified") coreDigest = inspected.coreDigest;
  }

  if (fingerprint) {
    const match = {
      platform: fingerprint.platform,
      stable: fingerprint.stable,
      unstable: fingerprint.unstable,
    };
    const existing = await models.User.findOne({
      id: userId,
      fingerprints: { $elemMatch: match },
    }).select("_id").lean();
    if (existing) {
      if (coreDigest) {
        await models.User.updateOne(
          { id: userId, fingerprints: { $elemMatch: match } },
          { $set: { "fingerprints.$.coreDigest": coreDigest } }
        );
      }
    } else {
      await models.User.updateOne(
        { id: userId },
        { $addToSet: { fingerprints: coreDigest ? { ...fingerprint, coreDigest } : fingerprint } }
      );
    }
  }

  await recordFingerprintDiagnostic({
    userId,
    source: "login",
    raw: rawFingerprint,
    fp: fingerprint,
    ...diagnostic,
  });
  return fingerprint;
}

module.exports = { recordLoginFingerprint };
