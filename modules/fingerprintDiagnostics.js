const { createHash } = require("node:crypto");
const models = require("../db/models");

const retention = 7 * 24 * 60 * 60 * 1000;
const digest = (value) => createHash("sha256").update(value, "utf8").digest("hex");
const text = (v, max) => typeof v === "string" && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
const integer = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const list = (v, max, check) => Array.isArray(v) && v.length <= max && v.every(check);
const object = (v, keys) => v && !Array.isArray(v) && typeof v === "object" && Object.keys(v).every((k) => keys.includes(k));

const MAX_STABLE_BYTES = 200 * 1024;
const MAX_UNSTABLE_BYTES = 4096;

// Explicit server-side control for the canvas-independent component core.
// Off by default, matching the diagnostics rollout: disabling it stops new
// cores being derived and stops matching on existing stored cores, without
// affecting legacy hash matching.
function coreMatchingEnabled() {
  return process.env.FINGERPRINT_CORE_MATCHING === "true";
}

// Digest of the stable fields except canvas. Canvas is kept in the raw stable
// hash, but privacy browsers randomise it per session (Firefox
// resistFingerprinting), so matching this canvas-independent core keeps a
// returning device recognisable while still requiring the same platform.
function stableCoreDigest(stable) {
  return digest(JSON.stringify({
    platform: stable.platform,
    hardwareConcurrency: stable.hardwareConcurrency,
    fonts: [...stable.fonts].sort(),
    webgl: stable.webgl ? {
      vendor: stable.webgl.vendor,
      renderer: stable.webgl.renderer,
      pixels: stable.webgl.pixels,
    } : null,
    screenSize: [...stable.screenSize].sort((a, b) => b - a),
    navigatorKeyCount: stable.navigatorKeyCount,
  }));
}

function inspectComponents(raw, fp) {
  if (raw == null) return { componentStatus: "absent" };
  if (!fp || fp.platform !== "web" || raw.version !== "web-v2") return { componentStatus: "unsupported" };
  // The client says it could not send the snapshot at all; that is not the same as
  // sending nothing, so keep the two distinguishable for whoever reads the record.
  if (raw.tooLarge === true) return { componentStatus: "oversized" };
  if (typeof raw.stable !== "string" || typeof raw.unstable !== "string" ||
      Buffer.byteLength(raw.stable) > MAX_STABLE_BYTES || Buffer.byteLength(raw.unstable) > MAX_UNSTABLE_BYTES) {
    return { componentStatus: "invalid" };
  }
  let stable, unstable;
  try {
    stable = JSON.parse(raw.stable);
    unstable = JSON.parse(raw.unstable);
  } catch (_) {
    return { componentStatus: "invalid" };
  }
  if (!object(stable, ["platform", "hardwareConcurrency", "fonts", "canvas", "webgl", "screenSize", "navigatorKeyCount"]) ||
      !object(unstable, ["userAgent", "timeZone", "timezoneOffset", "language", "languages"]) ||
      !text(stable.platform, 128) || !integer(stable.hardwareConcurrency, 1, 4096) ||
      !list(stable.fonts, 128, (s) => text(s, 64)) ||
      !list(stable.screenSize, 2, (v) => integer(v, 0, 100000)) || stable.screenSize.length !== 2 ||
      !integer(stable.navigatorKeyCount, 0, 4096) ||
      (stable.canvas !== null && (typeof stable.canvas !== "string" || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(stable.canvas))) ||
      (stable.webgl !== null && (!object(stable.webgl, ["vendor", "renderer", "pixels"]) ||
        !text(stable.webgl.vendor, 512) || !text(stable.webgl.renderer, 512) ||
        typeof stable.webgl.pixels !== "string" || !/^[0-9a-f]{64}$/.test(stable.webgl.pixels))) ||
      !text(unstable.userAgent, 1024) || !text(unstable.timeZone, 128) ||
      !integer(unstable.timezoneOffset, -1440, 1440) || !text(unstable.language, 64) ||
      !list(unstable.languages, 32, (s) => text(s, 64))) {
    return { componentStatus: "invalid" };
  }
  // Hash original wire bytes, not reserialized JSON.
  if (`v2:${digest(raw.stable)}` !== fp.stable || `v2:${digest(raw.unstable)}` !== fp.unstable) {
    return { componentStatus: "mismatch" };
  }
  const { canvas, ...fields } = stable;
  return {
    componentStatus: "verified",
    components: { stable: { ...fields, canvasDigest: canvas ? digest(canvas) : null }, unstable },
    ...(coreMatchingEnabled() ? { coreDigest: stableCoreDigest(stable) } : {}),
  };
}

async function recordFingerprintDiagnostic({ userId, source, raw, fp, checks, outcome }) {
  if (process.env.FINGERPRINT_DIAGNOSTICS !== "true" || !models.FingerprintDiagnostic) return;
  try {
    const at = new Date();
    const inspected = inspectComponents(raw?.components, fp);
    const { coreDigest: _coreDigest, ...diagnosticFingerprint } = fp || {};
    await models.FingerprintDiagnostic.create({
      userId, source, at, expiresAt: new Date(at.getTime() + retention), checks, outcome,
      signal: !fp ? (raw == null ? "absent" : "invalid") : "present",
      componentStatus: inspected.componentStatus,
      // Denied signups have no account; don't retain component values or hashes.
      // The server-derived core digest stays on User.fingerprints only.
      ...(userId && fp ? { fingerprint: diagnosticFingerprint, components: inspected.components } : {}),
    });
  } catch (_) {
    console.warn("Could not write fingerprint diagnostic");
  }
}

module.exports = { inspectComponents, stableCoreDigest, coreMatchingEnabled, recordFingerprintDiagnostic };
