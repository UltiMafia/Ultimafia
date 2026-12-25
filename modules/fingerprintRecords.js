const models = require("../db/models");
const { normalizeFingerprint } = require("./fingerprintBan");
const { inspectComponents, restrictDigestFor } = require("./fingerprintDiagnostics");

const RESTRICT_DIGEST_PATTERN = /^v1:[0-9a-f]{64}$/;

function normalizeRestrictDigest(value) {
  return typeof value === "string" && RESTRICT_DIGEST_PATTERN.test(value) ? value : null;
}

// Builds the normalized fingerprint keys and, when the client supplied a
// verified component snapshot, the server-derived restrict digest.
function prepareFingerprint(rawFingerprint) {
  const fingerprint = normalizeFingerprint(rawFingerprint);
  if (!fingerprint) return null;
  const inspected = inspectComponents(rawFingerprint && rawFingerprint.components, fingerprint);
  const restrictDigest = inspected.componentStatus === "verified"
    ? (normalizeRestrictDigest(inspected.restrictDigest) || restrictDigestFor(inspected.components))
    : null;
  return {
    fingerprint,
    record: restrictDigest ? { ...fingerprint, restrictDigest } : { ...fingerprint },
    restrictDigest,
    componentStatus: inspected.componentStatus,
    components: inspected.components,
  };
}

function recordFromPrepared(fingerprint, restrictDigest) {
  const normalized = normalizeFingerprint(fingerprint);
  if (!normalized) return null;
  const digest = normalizeRestrictDigest(restrictDigest);
  return digest ? { ...normalized, restrictDigest: digest } : { ...normalized };
}

// Stores one fingerprint tuple. Existing tuples are updated in place so
// $addToSet-style triple deduplication is preserved and legacy/initial records
// get the restrict digest without creating a duplicate subdocument.
async function enrichFingerprintRecord(userId, triple, digest) {
  const updated = await models.User.updateOne(
    { id: userId, fingerprints: { $elemMatch: triple } },
    { $set: { "fingerprints.$[f].restrictDigest": digest } },
    { arrayFilters: [{ "f.platform": triple.platform, "f.stable": triple.stable, "f.unstable": triple.unstable }] }
  ).exec();
  return !!(updated && updated.matchedCount > 0);
}

async function storeFingerprintRecord(userId, record) {
  if (!userId || !record) return;
  const triple = {
    platform: record.platform,
    stable: record.stable,
    unstable: record.unstable,
  };
  for (let attempt = 0; attempt < 4; attempt++) {
    if (record.restrictDigest) {
      if (await enrichFingerprintRecord(userId, triple, record.restrictDigest)) return;
    } else if (await models.User.exists({ id: userId, fingerprints: { $elemMatch: triple } })) {
      return;
    }
    // Insert only when no writer has added the triple yet. Concurrent writers
    // that lose the guard loop and enrich the winner's tuple in place, so
    // hash-only and verified observations cannot create duplicate subdocuments.
    const inserted = await models.User.updateOne(
      { id: userId, $nor: [{ fingerprints: { $elemMatch: triple } }] },
      { $push: { fingerprints: record } }
    ).exec();
    if (inserted && inserted.modifiedCount > 0) return;
  }
  if (record.restrictDigest) await enrichFingerprintRecord(userId, triple, record.restrictDigest);
}

async function recordFingerprintRecord(userId, rawFingerprint) {
  const prepared = prepareFingerprint(rawFingerprint);
  if (!prepared) return null;
  await storeFingerprintRecord(userId, prepared.record);
  return prepared;
}

module.exports = {
  prepareFingerprint,
  recordFromPrepared,
  normalizeRestrictDigest,
  storeFingerprintRecord,
  recordFingerprintRecord,
};
