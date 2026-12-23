"use strict";

// Offline IP intelligence: DB-IP City/ASN Lite MMDB lookups plus X4BNet
// VPN/datacenter prefix lists. All lookups are local; if data is missing or
// corrupt, classification degrades to source "unavailable" instead of throwing.

const fs = require("node:fs");
const fsp = fs.promises;
const path = require("node:path");
const net = require("node:net");

const DEFAULT_DIR = path.join(__dirname, "..", "data", "ip-reputation");
const CACHE_LIMIT = 5000;
const DATA_FILES = {
  city: "dbip-city-lite.mmdb",
  asn: "dbip-asn-lite.mmdb",
  vpnV4: "x4vpn-ipv4.txt",
  dcV4: "x4datacenter-ipv4.txt",
  vpnV6: "x4vpn-ipv6.txt",
  dcV6: "x4datacenter-ipv6.txt",
  meta: "meta.json",
};

function createState(dir) {
  return {
    dir,
    initialized: false,
    available: false,
    updatedAt: null,
    cityReader: null,
    asnReader: null,
    vpnV4: [],
    dcV4: [],
    vpnV6: [],
    dcV6: [],
    warningLogged: false,
    error: null,
  };
}

let state = createState(null);
let pendingInit = null;
let pendingDir = null;
const cache = new Map();

function normalizeIP(value) {
  if (typeof value !== "string") return null;
  let ip = value.trim();
  if (!ip) return null;
  if (ip.startsWith("[") && ip.endsWith("]")) ip = ip.slice(1, -1);
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped) ip = mapped[1];
  const family = net.isIP(ip);
  if (!family) return null;
  return family === 6 ? ip.toLowerCase() : ip;
}

function ipv4ToBigInt(ip) {
  return ip
    .split(".")
    .reduce((acc, part) => (acc << 8n) | BigInt(Number(part)), 0n);
}

function ipv6ToBigInt(ip) {
  let text = ip.toLowerCase();
  let tailV4 = null;
  // Handle embedded dotted-quad suffix (e.g. ::ffff:192.0.2.1 or 2001:db8::192.0.2.1).
  const lastColon = text.lastIndexOf(":");
  if (lastColon !== -1 && text.slice(lastColon + 1).includes(".")) {
    tailV4 = text.slice(lastColon + 1);
    const v4 = ipv4ToBigInt(tailV4);
    const high = Number((v4 >> 16n) & 0xffffn).toString(16);
    const low = Number(v4 & 0xffffn).toString(16);
    text = text.slice(0, lastColon + 1) + `${high}:${low}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - (head.length + tail.length);
  if (halves.length === 2 && missing < 0) return null;
  const groups = halves.length === 2
    ? [...head, ...new Array(missing).fill("0"), ...tail]
    : head;
  if (groups.length !== 8) return null;
  let value = 0n;
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    value = (value << 16n) | BigInt(parseInt(group, 16));
  }
  return value;
}

function parseAddress(value) {
  const ip = normalizeIP(value);
  if (!ip) return null;
  const family = net.isIP(ip);
  if (family === 4) {
    return { family: 4, value: Number(ipv4ToBigInt(ip)) };
  }
  const big = ipv6ToBigInt(ip);
  if (big === null) return null;
  return { family: 6, value: big };
}

function parsePrefix(value) {
  if (typeof value !== "string") return null;
  let text = value.trim();
  if (!text || text.startsWith("#")) return null;
  // Tolerate inline comments and stray whitespace in list files.
  const comment = text.indexOf("#");
  if (comment !== -1) text = text.slice(0, comment).trim();
  if (!text) return null;
  let addressPart = text;
  let bits = null;
  const slash = text.indexOf("/");
  if (slash !== -1) {
    addressPart = text.slice(0, slash).trim();
    const bitsText = text.slice(slash + 1).trim();
    if (!/^\d+$/.test(bitsText)) return null;
    bits = Number(bitsText);
  }
  const parsed = parseAddress(addressPart);
  if (!parsed) return null;
  const maxBits = parsed.family === 4 ? 32 : 128;
  if (bits === null) bits = maxBits;
  if (!Number.isInteger(bits) || bits < 0 || bits > maxBits) return null;

  const hostBits = BigInt(maxBits - bits);
  const maskBits = parsed.family === 4 ? 32n : 128n;
  const fullMask = (1n << maskBits) - 1n;
  const bigValue = BigInt(parsed.value);
  const startBig = ((bigValue >> hostBits) << hostBits) & fullMask;
  const endBig = startBig | ((1n << hostBits) - 1n);
  if (parsed.family === 4) {
    return { family: 4, start: Number(startBig), end: Number(endBig) };
  }
  return { family: 6, start: startBig, end: endBig };
}

function buildIntervals(input, family) {
  const lines = Array.isArray(input) ? input : String(input || "").split(/\r?\n/);
  const intervals = [];
  for (const line of lines) {
    const parsed = parsePrefix(line);
    if (!parsed) continue;
    if (family !== undefined && parsed.family !== family) continue;
    intervals.push(parsed);
  }
  intervals.sort((a, b) => {
    if (a.family !== b.family) return a.family - b.family;
    return a.start < b.start ? -1 : a.start > b.start ? 1 : 0;
  });
  const merged = [];
  for (const cur of intervals) {
    const prev = merged[merged.length - 1];
    if (!prev || prev.family !== cur.family) {
      merged.push({ family: cur.family, start: cur.start, end: cur.end });
      continue;
    }
    const adjacent = prev.family === 4
      ? cur.start <= prev.end + 1
      : cur.start <= prev.end + 1n;
    if (adjacent) {
      const extendsEnd = cur.end > prev.end;
      if (extendsEnd) prev.end = cur.end;
    } else {
      merged.push({ family: cur.family, start: cur.start, end: cur.end });
    }
  }
  return merged;
}

function matchesIntervals(value, intervals) {
  if (!Array.isArray(intervals) || intervals.length === 0) return false;
  let lo = 0;
  let hi = intervals.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cur = intervals[mid];
    if (value < cur.start) hi = mid - 1;
    else if (value > cur.end) lo = mid + 1;
    else return true;
  }
  return false;
}

function matchesList(parsed, intervals) {
  if (!parsed || !intervals || intervals.length === 0) return false;
  return matchesIntervals(parsed.value, intervals);
}

function cacheGet(key) {
  if (!cache.has(key)) return undefined;
  const value = cache.get(key);
  cache.delete(key);
  cache.set(key, value);
  return value;
}

function cacheSet(key, value) {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, value);
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
}

function cloneResult(result) {
  return {
    ...result,
    geo: result.geo ? { ...result.geo } : null,
    asn: result.asn ? { ...result.asn } : null,
  };
}

function readNames(field) {
  if (!field) return null;
  if (typeof field === "string") return field;
  const names = field.names || field;
  if (typeof names === "string") return names;
  if (names && typeof names === "object") {
    if (typeof names.en === "string") return names.en;
    for (const value of Object.values(names)) {
      if (typeof value === "string") return value;
    }
  }
  return null;
}

function extractGeo(record) {
  if (!record || typeof record !== "object") return null;
  const countryRecord = record.country;
  let country = null;
  if (countryRecord && typeof countryRecord === "object") {
    country =
      countryRecord.iso_code ||
      countryRecord.code ||
      readNames(countryRecord);
  } else if (typeof countryRecord === "string") {
    country = countryRecord;
  }
  country = country || record.country_iso_code || record.country_code || null;
  let region = null;
  const subdivisions = record.subdivisions || record.regions;
  if (Array.isArray(subdivisions) && subdivisions.length > 0) {
    const first = subdivisions[0];
    region = readNames(first) || (first && first.iso_code) || null;
  } else if (record.region) {
    region = readNames(record.region) || (typeof record.region === "string" ? record.region : null);
  } else if (record.region_name) {
    region = record.region_name;
  }
  const city = readNames(record.city) || record.city_name || null;
  const location = record.location || {};
  const latitude = location.latitude ?? record.latitude ?? null;
  const longitude = location.longitude ?? record.longitude ?? null;
  return {
    country: country || null,
    region: region || null,
    city: city || null,
    latitude: typeof latitude === "number" ? latitude : null,
    longitude: typeof longitude === "number" ? longitude : null,
  };
}

function extractAsn(record) {
  if (!record || typeof record !== "object") return null;
  const rawNumber =
    record.autonomous_system_number ??
    record.asn ??
    record.as_number ??
    record.autonomous_system_organization_number ??
    null;
  const number = rawNumber === null || rawNumber === undefined ? null : Number(rawNumber);
  const organization =
    record.autonomous_system_organization ??
    record.as_name ??
    record.as_org ??
    record.organization ??
    record.isp ??
    null;
  if (number === null && !organization) return null;
  return {
    number: Number.isFinite(number) ? number : null,
    organization: typeof organization === "string" ? organization : null,
  };
}

function resolveDir(options) {
  const dir = options && options.dir;
  return path.resolve(dir || process.env.IP_REPUTATION_DIR || DEFAULT_DIR);
}

async function loadState(dir) {
  const next = createState(dir);
  try {
    const [cityBuf, asnBuf, vpnV4Text, dcV4Text, vpnV6Text, dcV6Text, metaText] =
      await Promise.all([
        fsp.readFile(path.join(dir, DATA_FILES.city)),
        fsp.readFile(path.join(dir, DATA_FILES.asn)),
        fsp.readFile(path.join(dir, DATA_FILES.vpnV4), "utf8"),
        fsp.readFile(path.join(dir, DATA_FILES.dcV4), "utf8"),
        fsp.readFile(path.join(dir, DATA_FILES.vpnV6), "utf8"),
        fsp.readFile(path.join(dir, DATA_FILES.dcV6), "utf8"),
        fsp.readFile(path.join(dir, DATA_FILES.meta), "utf8"),
      ]);

    if (!cityBuf.length || !asnBuf.length) throw new Error("MMDB data file is empty");
    const mmdb = require("mmdb-lib");
    const Reader = mmdb.Reader || (mmdb.default && mmdb.default.Reader);
    if (typeof Reader !== "function") throw new Error("mmdb-lib Reader is unavailable");

    next.cityReader = new Reader(cityBuf);
    next.asnReader = new Reader(asnBuf);
    next.vpnV4 = buildIntervals(vpnV4Text, 4);
    next.dcV4 = buildIntervals(dcV4Text, 4);
    next.vpnV6 = buildIntervals(vpnV6Text, 6);
    next.dcV6 = buildIntervals(dcV6Text, 6);
    if (!next.vpnV4.length || !next.dcV4.length || !next.vpnV6.length || !next.dcV6.length) {
      throw new Error("IP reputation prefix data is empty or malformed");
    }

    try {
      const meta = JSON.parse(metaText);
      next.updatedAt = typeof meta.updatedAt === "string" ? meta.updatedAt : null;
    } catch (_) {
      next.updatedAt = null;
    }
    next.available = true;
  } catch (error) {
    next.available = false;
    next.error = error && error.message ? error.message : String(error);
    next.cityReader = null;
    next.asnReader = null;
    next.vpnV4 = [];
    next.dcV4 = [];
    next.vpnV6 = [];
    next.dcV6 = [];
  }
  next.initialized = true;
  return next;
}

async function init(options = {}) {
  const dir = resolveDir(options);
  if (state.initialized && state.dir === dir) return status();
  if (pendingInit && pendingDir === dir) {
    await pendingInit;
    return status();
  }
  const job = loadState(dir).then((next) => {
    state = next;
    cache.clear();
    return status();
  });
  pendingInit = job;
  pendingDir = dir;
  try {
    await job;
    return status();
  } finally {
    if (pendingInit === job) {
      pendingInit = null;
      pendingDir = null;
    }
  }
}

function unavailableResult(ip) {
  return {
    ip,
    geo: null,
    asn: null,
    vpn: false,
    datacenter: false,
    isVpnOrHosting: false,
    source: "unavailable",
  };
}

function warnUnavailableOnce() {
  if (state.warningLogged) return;
  state.warningLogged = true;
  const reason = state.error ? `: ${state.error}` : "";
  console.warn(`[ipReputation] data unavailable in ${state.dir || "unknown"}${reason}`);
}

function lookup(reader, ip) {
  if (!reader) return null;
  try {
    const record = reader.get(ip);
    return record || null;
  } catch (_) {
    return null;
  }
}

async function classify(rawIp) {
  const ip = normalizeIP(rawIp);
  if (!ip) return null;
  if (!state.initialized) await init();

  const cached = cacheGet(ip);
  if (cached) return cloneResult(cached);

  if (!state.available) {
    warnUnavailableOnce();
    const result = unavailableResult(ip);
    cacheSet(ip, result);
    return cloneResult(result);
  }

  try {
    const parsed = parseAddress(ip);
    let vpn = false;
    let datacenter = false;
    if (parsed) {
      if (parsed.family === 4) {
        vpn = matchesIntervals(parsed.value, state.vpnV4);
        datacenter = matchesIntervals(parsed.value, state.dcV4);
      } else {
        vpn = matchesIntervals(parsed.value, state.vpnV6);
        datacenter = matchesIntervals(parsed.value, state.dcV6);
      }
    }
    const geo = extractGeo(lookup(state.cityReader, ip));
    const asn = extractAsn(lookup(state.asnReader, ip));
    const result = {
      ip,
      geo,
      asn,
      vpn,
      datacenter,
      isVpnOrHosting: Boolean(vpn || datacenter),
      source: "local",
    };
    cacheSet(ip, result);
    return cloneResult(result);
  } catch (error) {
    state.available = false;
    state.error = error && error.message ? error.message : String(error);
    warnUnavailableOnce();
    const result = unavailableResult(ip);
    cacheSet(ip, result);
    return cloneResult(result);
  }
}

async function isVpnOrHosting(rawIp) {
  const result = await classify(rawIp);
  return Boolean(result && result.isVpnOrHosting);
}

function status() {
  return {
    available: Boolean(state.available),
    dir: state.dir || resolveDir(),
    updatedAt: state.updatedAt || null,
  };
}

const _internals = {
  buildIntervals,
  matchesIntervals,
  parsePrefix,
  parseAddress,
  normalizeIP,
  extractGeo,
  extractAsn,
  cache,
  CACHE_LIMIT,
  clearCache: () => cache.clear(),
};

module.exports = {
  init,
  classify,
  isVpnOrHosting,
  status,
  _internals,
};
