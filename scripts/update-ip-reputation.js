#!/usr/bin/env node
"use strict";

// Downloads free, local IP intelligence data:
//   - DB-IP City Lite and ASN Lite MMDBs (gz, current or previous UTC month)
//   - X4BNet VPN and datacenter prefix lists (IPv4/IPv6)
// Writes atomically into <repo>/data/ip-reputation (or --dir / IP_REPUTATION_DIR).

const fs = require("node:fs");
const fsp = fs.promises;
const path = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const zlib = require("node:zlib");
const { _internals: { parsePrefix } } = require("../modules/ipReputation");

const DEFAULT_DIR = path.join(__dirname, "..", "data", "ip-reputation");
const REQUEST_TIMEOUT_MS = 5 * 60 * 1000;

function parseArgs(argv) {
  let dir = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dir") {
      dir = argv[++i];
      if (!dir) throw new Error("--dir requires a path");
    } else if (arg.startsWith("--dir=")) {
      dir = arg.slice("--dir=".length);
    } else if (arg === "--help" || arg === "-h") {
      console.log("Usage: node scripts/update-ip-reputation.js [--dir <path>]");
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { dir: dir || process.env.IP_REPUTATION_DIR || DEFAULT_DIR };
}

function dbipMonth(offset) {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

async function fetchWithTimeout(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  return res;
}

async function fetchDbip(kind) {
  let lastStatus = null;
  for (const offset of [0, -1]) {
    const month = dbipMonth(offset);
    const url = `https://download.db-ip.com/free/dbip-${kind}-lite-${month}.mmdb.gz`;
    const res = await fetchWithTimeout(url);
    if (res.status === 404) {
      if (res.body) await res.body.cancel().catch(() => {});
      lastStatus = 404;
      continue;
    }
    if (!res.ok) {
      if (res.body) await res.body.cancel().catch(() => {});
      throw new Error(`GET ${url} failed: HTTP ${res.status}`);
    }
    return { res, url };
  }
  throw new Error(`GET dbip-${kind}-lite failed: HTTP ${lastStatus || 404} for current and previous month`);
}

async function streamToFile(body, dest, transform) {
  if (!body) throw new Error(`Empty response body for ${dest}`);
  const source = Readable.fromWeb(body);
  if (transform) {
    await pipeline(source, transform, fs.createWriteStream(dest));
  } else {
    await pipeline(source, fs.createWriteStream(dest));
  }
}

async function main() {
  const { dir } = parseArgs(process.argv.slice(2));
  const targetDir = path.resolve(dir);
  await fsp.mkdir(targetDir, { recursive: true });

  const suffix = `.tmp-${process.pid}-${Date.now()}`;
  const jobs = [
    { name: "dbip-city-lite.mmdb", kind: "dbip", dbip: "city" },
    { name: "dbip-asn-lite.mmdb", kind: "dbip", dbip: "asn" },
    {
      name: "x4vpn-ipv4.txt",
      kind: "plain",
      url: "https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/vpn/ipv4.txt",
    },
    {
      name: "x4datacenter-ipv4.txt",
      kind: "plain",
      url: "https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/datacenter/ipv4.txt",
    },
    {
      name: "x4vpn-ipv6.txt",
      kind: "plain",
      url: "https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/vpn/ipv6.txt",
    },
    {
      name: "x4datacenter-ipv6.txt",
      kind: "plain",
      url: "https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/datacenter/ipv6.txt",
    },
  ];

  const temps = [];
  const results = [];

  async function cleanup() {
    await Promise.all(temps.map((file) => fsp.rm(file, { force: true }).catch(() => {})));
  }

  try {
    for (const job of jobs) {
      const tmpPath = path.join(targetDir, `${job.name}${suffix}`);
      temps.push(tmpPath);
      let url;
      if (job.kind === "dbip") {
        const fetched = await fetchDbip(job.dbip);
        url = fetched.url;
        await streamToFile(fetched.res.body, tmpPath, zlib.createGunzip());
      } else {
        url = job.url;
        const res = await fetchWithTimeout(url);
        if (!res.ok) {
          if (res.body) await res.body.cancel().catch(() => {});
          throw new Error(`GET ${url} failed: HTTP ${res.status}`);
        }
        await streamToFile(res.body, tmpPath);
      }
      const stat = await fsp.stat(tmpPath);
      if (!stat.size) throw new Error(`Downloaded file is empty: ${job.name}`);
      if (job.kind === "plain") {
        const family = job.name.includes("ipv6") ? 6 : 4;
        const content = await fsp.readFile(tmpPath, "utf8");
        let valid = 0;
        let invalid = 0;
        for (const rawLine of content.split(/\r?\n/)) {
          const line = rawLine.trim();
          if (!line || line.startsWith("#")) continue;
          const parsed = parsePrefix(line);
          if (parsed && parsed.family === family) valid++;
          else invalid++;
        }
        if (!valid || invalid) {
          throw new Error(`Downloaded prefix list is malformed: ${job.name} (${valid} valid, ${invalid} invalid)`);
        }
      }
      results.push({ ...job, url, tmpPath, bytes: stat.size });
      console.log(`  downloaded ${job.name} (${stat.size} bytes)`);
    }

    // Publish all files and metadata only after every download succeeded.
    const files = {};
    for (const result of results) {
      const finalPath = path.join(targetDir, result.name);
      await fsp.rename(result.tmpPath, finalPath);
      files[result.name] = { bytes: result.bytes, url: result.url };
    }

    const meta = { updatedAt: new Date().toISOString(), files };
    const metaTmp = path.join(targetDir, `meta.json${suffix}`);
    temps.push(metaTmp);
    await fsp.writeFile(metaTmp, `${JSON.stringify(meta, null, 2)}\n`);
    await fsp.rename(metaTmp, path.join(targetDir, "meta.json"));

    console.log(`Updated IP reputation data in ${targetDir}`);
    console.log(`  updatedAt: ${meta.updatedAt}`);
  } catch (error) {
    await cleanup();
    throw error;
  }
}

main().catch((error) => {
  console.error(`Failed to update IP reputation data: ${error && error.message ? error.message : error}`);
  process.exitCode = 1;
});
