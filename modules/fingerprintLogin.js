const models = require("../db/models");
const { inspectComponents, recordFingerprintDiagnostic } = require("./fingerprintDiagnostics");
const { normalizeFingerprint } = require("./fingerprintBan");

async function recordLoginFingerprint(userId, rawFingerprint, diagnostic = {}) {
  const fingerprint = normalizeFingerprint(rawFingerprint);
  let coreDigest = null;
  if (fingerprint) {
    const inspected = inspectComponents(rawFingerprint?.components, fingerprint);
    if (inspected.componentStatus === "verified" && inspected.coreDigest) coreDigest = inspected.coreDigest;
  }

  if (fingerprint) {
    const match = {
      platform: fingerprint.platform,
      stable: fingerprint.stable,
      unstable: fingerprint.unstable,
    };
    const record = coreDigest ? { ...fingerprint, coreDigest } : fingerprint;
    // The conditional push is one atomic document update: concurrent logins
    // cannot both insert the same triple (with or without a verified core).
    await models.User.updateOne(
      { id: userId, $nor: [{ fingerprints: { $elemMatch: match } }] },
      { $push: { fingerprints: record } }
    );
    if (coreDigest) {
      await models.User.updateOne(
        { id: userId, fingerprints: { $elemMatch: match } },
        { $set: { "fingerprints.$.coreDigest": coreDigest } }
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
