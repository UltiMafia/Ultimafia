const net = require("node:net");
const { normalizeIP, ipv4ToInt } = require("./clientIp");

// Mobile carrier range used by ban-evading accounts (172.56.104.0 - 172.56.109.255).
// Kept as two CIDRs because 104-109 is not a single aligned block:
// 172.56.104.0/22 covers 104-107, 172.56.108.0/23 covers 108-109.
const BLOCKED_IPV4_RANGES = ["172.56.104.0/22", "172.56.108.0/23"];

function parseCidr(cidr) {
  const [base, bitsText] = String(cidr).split("/");
  const baseInt = ipv4ToInt(base);
  const bits = Number(bitsText);
  if (baseInt === null || !Number.isInteger(bits) || bits < 0 || bits > 32)
    return null;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return { network: (baseInt & mask) >>> 0, mask };
}

const PARSED_RANGES = BLOCKED_IPV4_RANGES.map(parseCidr).filter(Boolean);

function ipInCidr(ip, cidr) {
  const parsed = typeof cidr === "string" ? parseCidr(cidr) : cidr;
  if (!parsed) return false;
  const value = ipv4ToInt(ip);
  if (value === null) return false;
  return ((value & parsed.mask) >>> 0) === parsed.network;
}

function isBlockedIP(ip) {
  const normalized = normalizeIP(ip);
  if (!normalized || net.isIP(normalized) !== 4) return false;
  return PARSED_RANGES.some((range) => ipInCidr(normalized, range));
}

module.exports = { BLOCKED_IPV4_RANGES, isBlockedIP, ipInCidr, parseCidr };
