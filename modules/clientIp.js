const net = require("node:net");

// Normalize an address for storage/comparison: trim whitespace, drop IPv6
// brackets, unwrap IPv4-mapped IPv6 (::ffff:1.2.3.4), and reject anything that
// is not a real IP address (client-supplied headers can be arbitrary strings).
function normalizeIP(value) {
  if (typeof value !== "string") return null;
  let ip = value.trim();
  if (!ip) return null;
  if (ip.startsWith("[") && ip.endsWith("]")) ip = ip.slice(1, -1);
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped) ip = mapped[1];
  return net.isIP(ip) ? ip : null;
}

function ipv4ToInt(ip) {
  const normalized = normalizeIP(ip);
  if (!normalized || net.isIP(normalized) !== 4) return null;
  return normalized
    .split(".")
    .reduce((acc, part) => ((acc << 8) | Number(part)) >>> 0, 0);
}

// Addresses a request may legitimately originate from when it reaches the
// backend: the local machine and private container/LAN networks. A request
// whose socket address is outside these ranges is a direct client and its
// forwarding headers are ignored.
function isTrustedProxy(value) {
  const ip = normalizeIP(value);
  if (!ip) return false;
  if (ip === "::1") return true;
  if (net.isIP(ip) === 6) {
    const lower = ip.toLowerCase();
    return lower.startsWith("fe80:") || /^f[cd][0-9a-f]{2}:/.test(lower);
  }
  const n = ipv4ToInt(ip);
  return (
    (n >= 0x7f000000 && n <= 0x7fffffff) || // 127.0.0.0/8 loopback
    (n >= 0x0a000000 && n <= 0x0affffff) || // 10.0.0.0/8
    (n >= 0xac100000 && n <= 0xac1fffff) || // 172.16.0.0/12
    (n >= 0xc0a80000 && n <= 0xc0a8ffff) || // 192.168.0.0/16
    (n >= 0xa9fe0000 && n <= 0xa9feffff) // 169.254.0.0/16 link-local
  );
}

function forwardedEntries(value) {
  if (Array.isArray(value)) value = value.join(",");
  if (typeof value !== "string") return [];
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

// Resolve the client address. Forwarding headers are honoured only when the
// socket peer is a trusted proxy. The chain is read right-to-left (nearest
// hop first) and malformed entries are skipped, so a client cannot choose its
// own address by prepending X-Forwarded-For values. When no socket address is
// present (unit fixtures), the rightmost valid forwarded address is used.
function resolveClientIP(req) {
  const headers = (req && req.headers) || {};
  const connection = req && (req.socket || req.connection);
  const remote = normalizeIP(connection && connection.remoteAddress);

  const forwarded = forwardedEntries(headers["x-forwarded-for"]);
  const rightmostForwarded = () => {
    for (let i = forwarded.length - 1; i >= 0; i--) {
      const ip = normalizeIP(forwarded[i]);
      if (ip && !isTrustedProxy(ip)) return ip;
    }
    return null;
  };

  if (!remote) return rightmostForwarded() || normalizeIP(headers["x-real-ip"]);
  if (!isTrustedProxy(remote)) return remote;

  for (let i = forwarded.length - 1; i >= 0; i--) {
    const ip = normalizeIP(forwarded[i]);
    if (!ip) continue;
    if (!isTrustedProxy(ip)) return ip;
  }
  const real = normalizeIP(headers["x-real-ip"]);
  if (real && !isTrustedProxy(real)) return real;
  return remote;
}

module.exports = { normalizeIP, ipv4ToInt, isTrustedProxy, resolveClientIP };
