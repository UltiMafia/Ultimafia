// Request paths whose contents must never be written to HTTP access logs.
// Viewing device fingerprint diagnostics takes a target userId (and optionally
// full device components); Morgan's access log would otherwise record it.
const PRIVATE_ACCESS_PATHS = [/^\/api\/mod\/fingerprintDiagnostics\/?$/i];

function isPrivateAccessPath(pathname) {
  if (typeof pathname !== "string") return false;
  const path = pathname.split("?")[0];
  return PRIVATE_ACCESS_PATHS.some((pattern) => pattern.test(path));
}

module.exports = { isPrivateAccessPath };
