// Request paths whose contents must never be written to HTTP access logs.
// Viewing device fingerprint diagnostics takes a target userId (and optionally
// full device components); Morgan's access log would otherwise record it.
const path = require("node:path");

const PRIVATE_ACCESS_PATHS = [/^\/api\/mod\/fingerprintdiagnostics$/i];

function normalizeAccessPath(pathname) {
  if (typeof pathname !== "string") return "";
  let value = pathname.split("?")[0];
  try {
    value = decodeURIComponent(value);
  } catch (e) {
    // Keep the raw path if it is not valid percent-encoding.
  }
  // Express nested routers accept repeated slashes and dot segments; match the
  // same normalized target so no equivalent spelling reaches the access log.
  value = path.posix.normalize(value.replace(/\/+/g, "/"));
  if (value.length > 1) value = value.replace(/\/+$/, "");
  return value;
}

function isPrivateAccessPath(pathname) {
  const normalized = normalizeAccessPath(pathname);
  if (!normalized) return false;
  return PRIVATE_ACCESS_PATHS.some((pattern) => pattern.test(normalized));
}

module.exports = { isPrivateAccessPath };
