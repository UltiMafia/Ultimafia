const { createHash } = require("node:crypto");
const models = require("../db/models");

const digest = (value) => createHash("sha256").update(value, "utf8").digest("hex");
const text = (v, max) => typeof v === "string" && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
const nonEmptyText = (v, max) => text(v, max) && v.trim().length > 0;
const integer = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const list = (v, max, check) => Array.isArray(v) && v.length <= max && v.every(check);
const object = (v, keys) => v && !Array.isArray(v) && typeof v === "object" && Object.keys(v).every((k) => keys.includes(k));

const MAX_STABLE_BYTES = 200 * 1024;
const MAX_UNSTABLE_BYTES = 4096;
const RESTRICT_DIGEST_PREFIX = "v1:";
const STABLE_FIELDS = ["platform", "hardwareConcurrency", "fonts", "webgl", "screenSize", "navigatorKeyCount", "canvasDigest"];
const UNSTABLE_FIELDS = ["userAgent", "timeZone", "timezoneOffset", "language", "languages"];

// Restrict tier: stable fields without canvas, plus the client's timezone and
// languages. userAgent and timezoneOffset are deliberately excluded because
// browser updates and DST/travel change them without a device change. Every
// included environment field must be present and non-empty.
function restrictDigestFor(components) {
  const stable = components && components.stable;
  const unstable = components && components.unstable;
  if (!object(stable, STABLE_FIELDS) || !object(unstable, UNSTABLE_FIELDS)) return null;
  if (!nonEmptyText(stable.platform, 128) ||
      !integer(stable.hardwareConcurrency, 1, 4096) ||
      !list(stable.fonts, 128, (s) => text(s, 64)) ||
      !list(stable.screenSize, 2, (v) => integer(v, 0, 100000)) || stable.screenSize.length !== 2 ||
      !integer(stable.navigatorKeyCount, 0, 4096)) return null;
  const webgl = stable.webgl;
  if (webgl !== null &&
      (!object(webgl, ["vendor", "renderer", "pixels"]) ||
       !text(webgl.vendor, 512) || !text(webgl.renderer, 512) ||
       typeof webgl.pixels !== "string" || !/^[0-9a-f]{64}$/.test(webgl.pixels))) return null;
  if (!nonEmptyText(unstable.timeZone, 128) ||
      !nonEmptyText(unstable.language, 64) ||
      !Array.isArray(unstable.languages) || unstable.languages.length === 0 ||
      unstable.languages.length > 32 || !unstable.languages.every((s) => nonEmptyText(s, 64))) return null;

  const payload = {
    version: 1,
    platform: stable.platform,
    hardwareConcurrency: stable.hardwareConcurrency,
    fonts: stable.fonts.slice().sort(),
    webgl: webgl ? { vendor: webgl.vendor, renderer: webgl.renderer, pixels: webgl.pixels } : null,
    screenSize: stable.screenSize.slice().sort((a, b) => b - a),
    navigatorKeyCount: stable.navigatorKeyCount,
    timeZone: unstable.timeZone,
    language: unstable.language,
    languages: unstable.languages.slice(),
  };
  return RESTRICT_DIGEST_PREFIX + digest(JSON.stringify(payload));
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
      !object(unstable, UNSTABLE_FIELDS) ||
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
  const components = { stable: { ...fields, canvasDigest: canvas ? digest(canvas) : null }, unstable };
  const restrictDigest = restrictDigestFor(components);
  return {
    componentStatus: "verified",
    components,
    ...(restrictDigest ? { restrictDigest } : {}),
  };
}

// Pending signup sessions and the Discord OAuth stash may carry this result,
// never the raw client snapshot.
function prepareFingerprintDiagnostic(raw, fp) {
  return {
    signal: !fp ? (raw == null ? "absent" : "invalid") : "present",
    ...inspectComponents(raw?.components, fp),
  };
}

async function recordFingerprintDiagnostic({ userId, source, raw, fp, checks, outcome, diagnostic, ip }) {
  if (!models.FingerprintDiagnostic) return;
  try {
    const at = new Date();
    const inspected = diagnostic ?? prepareFingerprintDiagnostic(raw, fp);
    const connectionIp =
      typeof ip === "string" && text(ip, 128) && ip.trim().length
        ? ip.trim()
        : null;
    await models.FingerprintDiagnostic.create({
      userId, source, at, checks, outcome,
      signal: inspected.signal,
      componentStatus: inspected.componentStatus,
      ...(connectionIp ? { ip: connectionIp } : {}),
      ...(fp ? { fingerprint: fp } : {}),
      ...(inspected.components ? { components: inspected.components } : {}),
    });
  } catch (_) {
    console.warn("Could not write fingerprint diagnostic");
  }
}

module.exports = { inspectComponents, restrictDigestFor, prepareFingerprintDiagnostic, recordFingerprintDiagnostic };
