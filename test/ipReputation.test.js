const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const chai = require("chai");

const { expect } = chai;
chai.should();

const ipReputation = require("../modules/ipReputation");
const {
  buildIntervals,
  matchesIntervals,
  parsePrefix,
  parseAddress,
  normalizeIP,
  cache,
  CACHE_LIMIT,
  clearCache,
} = ipReputation._internals;

const DATA_DIR =
  process.env.IP_REPUTATION_DIR || path.join(__dirname, "..", "data", "ip-reputation");
const REQUIRED_DATA_FILES = [
  "dbip-city-lite.mmdb",
  "dbip-asn-lite.mmdb",
  "x4vpn-ipv4.txt",
  "x4datacenter-ipv4.txt",
  "x4vpn-ipv6.txt",
  "x4datacenter-ipv6.txt",
  "meta.json",
];

describe("modules/ipReputation", function () {
  this.timeout(30000);

  let tempRoot;
  let missingDir;

  before(function () {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ip-reputation-test-"));
    missingDir = path.join(tempRoot, "missing");
  });

  after(function () {
    if (tempRoot) fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  describe("prefix and interval matching", function () {
    it("parses IPv4 prefixes and single addresses", function () {
      const cidr = parsePrefix("10.0.0.0/8");
      expect(cidr).to.deep.equal({
        family: 4,
        start: 0x0a000000,
        end: 0x0affffff,
      });
      const single = parsePrefix("192.168.1.5");
      expect(single).to.deep.equal({
        family: 4,
        start: 0xc0a80105,
        end: 0xc0a80105,
      });
      expect(parsePrefix("0.0.0.0/0")).to.deep.equal({
        family: 4,
        start: 0,
        end: 0xffffffff,
      });
    });

    it("parses IPv6 prefixes and IPv4-mapped addresses", function () {
      const cidr = parsePrefix("2001:db8::/32");
      expect(cidr.family).to.equal(6);
      expect(cidr.start).to.equal(0x20010db8000000000000000000000000n);
      expect(cidr.end).to.equal(0x20010db8ffffffffffffffffffffffffn);
      expect(parsePrefix("::1")).to.deep.equal({
        family: 6,
        start: 1n,
        end: 1n,
      });
      expect(parsePrefix("::ffff:10.0.0.1")).to.deep.equal({
        family: 4,
        start: 0x0a000001,
        end: 0x0a000001,
      });
      expect(parseAddress("::ffff:1.2.3.4")).to.deep.equal({
        family: 4,
        value: 0x01020304,
      });
    });

    it("rejects malformed prefixes", function () {
      for (const value of [
        "",
        "not-an-ip",
        "10.0.0.0/33",
        "2001:db8::/129",
        "10.0.0.0/-1",
        "10.0.0.0/abc",
        "300.1.1.1/24",
      ]) {
        expect(parsePrefix(value), JSON.stringify(value)).to.equal(null);
      }
      expect(parsePrefix("# comment")).to.equal(null);
    });

    it("merges and matches sorted IPv4 intervals by binary search", function () {
      const intervals = buildIntervals(
        ["10.0.0.0/8", "10.1.0.0/16", "192.168.0.0/16", "invalid-line"].join("\n"),
        4
      );
      expect(intervals).to.deep.equal([
        { family: 4, start: 0x0a000000, end: 0x0affffff },
        { family: 4, start: 0xc0a80000, end: 0xc0a8ffff },
      ]);
      const match = (ip) => matchesIntervals(parseAddress(ip).value, intervals);
      expect(match("10.0.0.0")).to.equal(true);
      expect(match("10.20.30.40")).to.equal(true);
      expect(match("10.255.255.255")).to.equal(true);
      expect(match("11.0.0.0")).to.equal(false);
      expect(match("9.255.255.255")).to.equal(false);
      expect(match("192.168.1.1")).to.equal(true);
      expect(match("192.169.0.0")).to.equal(false);
      expect(match("192.167.255.255")).to.equal(false);
    });

    it("merges and matches IPv6 intervals with BigInt values", function () {
      const intervals = buildIntervals(
        ["2001:db8::/32", "2001:db8:1::/48", "fc00::/7"].join("\n"),
        6
      );
      expect(intervals).to.deep.equal([
        {
          family: 6,
          start: 0x20010db8000000000000000000000000n,
          end: 0x20010db8ffffffffffffffffffffffffn,
        },
        {
          family: 6,
          start: 0xfc000000000000000000000000000000n,
          end: 0xfdffffffffffffffffffffffffffffffn,
        },
      ]);
      const match = (ip) => matchesIntervals(parseAddress(ip).value, intervals);
      expect(match("2001:db8::1")).to.equal(true);
      expect(match("2001:db8:ffff:ffff:ffff:ffff:ffff:ffff")).to.equal(true);
      expect(match("2001:db9::1")).to.equal(false);
      expect(match("2001:db7::1")).to.equal(false);
      expect(match("fc00::1")).to.equal(true);
      expect(match("fdff::1")).to.equal(true);
      expect(match("fe00::1")).to.equal(false);
    });

    it("normalizes IPs and rejects invalid input", async function () {
      expect(normalizeIP(" ::ffff:172.56.104.49 ")).to.equal("172.56.104.49");
      expect(normalizeIP("[2001:DB8::1]")).to.equal("2001:db8::1");
      expect(normalizeIP("999.1.1.1")).to.equal(null);
      expect(await ipReputation.classify("not-an-ip")).to.equal(null);
      expect(await ipReputation.classify("")).to.equal(null);
      expect(await ipReputation.classify("::ffff:999.1.1.1")).to.equal(null);
      expect(await ipReputation.isVpnOrHosting("not-an-ip")).to.equal(false);
    });
  });

  describe("missing or corrupt data", function () {
    it("degrades to unavailable without throwing", async function () {
      const result = await ipReputation.init({ dir: missingDir });
      expect(result.available).to.equal(false);
      expect(result.dir).to.equal(missingDir);
      expect(result.updatedAt).to.equal(null);

      const classified = await ipReputation.classify("8.8.8.8");
      expect(classified).to.deep.equal({
        ip: "8.8.8.8",
        geo: null,
        asn: null,
        vpn: false,
        datacenter: false,
        isVpnOrHosting: false,
        source: "unavailable",
      });
      expect(await ipReputation.isVpnOrHosting("8.8.8.8")).to.equal(false);
      expect(await ipReputation.classify("bad")).to.equal(null);
      expect(ipReputation.status().available).to.equal(false);
    });

    it("treats corrupt files as unavailable", async function () {
      const corruptDir = path.join(tempRoot, "corrupt");
      fs.mkdirSync(corruptDir, { recursive: true });
      for (const name of REQUIRED_DATA_FILES) {
        fs.writeFileSync(path.join(corruptDir, name), name.endsWith(".mmdb") ? "junk" : "");
      }
      const result = await ipReputation.init({ dir: corruptDir });
      expect(result.available).to.equal(false);
      const classified = await ipReputation.classify("1.1.1.1");
      expect(classified.source).to.equal("unavailable");
      expect(classified.isVpnOrHosting).to.equal(false);
    });

    it("treats empty or malformed prefix files as unavailable even with valid MMDBs", async function () {
      const badDir = path.join(tempRoot, "bad-prefixes");
      fs.mkdirSync(badDir, { recursive: true });
      for (const name of ["dbip-city-lite.mmdb", "dbip-asn-lite.mmdb", "meta.json"]) {
        const source = path.join(DATA_DIR, name);
        if (fs.existsSync(source)) fs.copyFileSync(source, path.join(badDir, name));
      }
      fs.writeFileSync(path.join(badDir, "x4vpn-ipv4.txt"), "not-a-prefix\n");
      fs.writeFileSync(path.join(badDir, "x4datacenter-ipv4.txt"), "");
      fs.writeFileSync(path.join(badDir, "x4vpn-ipv6.txt"), "not-a-prefix\n");
      fs.writeFileSync(path.join(badDir, "x4datacenter-ipv6.txt"), "2001:db8::/32\n");
      const result = await ipReputation.init({ dir: badDir });
      expect(result.available).to.equal(false);
      const classified = await ipReputation.classify("1.1.1.1");
      expect(classified.source).to.equal("unavailable");
      expect(classified.isVpnOrHosting).to.equal(false);
    });
  });

  describe("cache bounds", function () {
    it("caps cached classifications and evicts the oldest entry", async function () {
      await ipReputation.init({ dir: missingDir });
      clearCache();
      // Ensure the cache is empty before filling it past the cap.
      cache.size.should.equal(0);
      let lastIp = null;
      for (let i = 0; i <= CACHE_LIMIT; i++) {
        const ip = `10.${(i >> 16) & 0xff}.${(i >> 8) & 0xff}.${i & 0xff}`;
        lastIp = ip;
        await ipReputation.classify(ip);
      }
      cache.size.should.equal(CACHE_LIMIT);
      cache.has("10.0.0.0").should.equal(false);
      cache.has(lastIp).should.equal(true);
    });
  });

  describe("data-backed classification", function () {
    before(async function () {
      const missingFiles = REQUIRED_DATA_FILES.filter(
        (name) => !fs.existsSync(path.join(DATA_DIR, name))
      );
      if (missingFiles.length > 0) {
        this.skip();
      }
      const result = await ipReputation.init({ dir: DATA_DIR });
      if (!result.available) this.skip();
    });

    it("reports local status and loads the data", function () {
      const status = ipReputation.status();
      status.available.should.equal(true);
      status.dir.should.equal(path.resolve(DATA_DIR));
      expect(status.updatedAt).to.be.a("string");
    });

    it("flags Datacamp New York as VPN/hosting", async function () {
      const result = await ipReputation.classify("138.199.52.194");
      result.source.should.equal("local");
      expect(result.vpn || result.datacenter).to.equal(true);
      result.isVpnOrHosting.should.equal(true);
      result.geo.country.should.equal("US");
      result.geo.city.should.equal("New York");
      result.asn.number.should.equal(212238);
      result.asn.organization.should.include("Datacamp");
      expect(await ipReputation.isVpnOrHosting("138.199.52.194")).to.equal(true);
    });

    it("does not flag T-Mobile mobile range as VPN/hosting", async function () {
      const result = await ipReputation.classify("172.56.104.49");
      result.source.should.equal("local");
      result.vpn.should.equal(false);
      result.datacenter.should.equal(false);
      result.isVpnOrHosting.should.equal(false);
      result.asn.number.should.equal(21928);
      result.geo.country.should.equal("US");
      expect(await ipReputation.isVpnOrHosting("172.56.104.49")).to.equal(false);
    });

    it("does not flag RCN as VPN/hosting", async function () {
      const result = await ipReputation.classify("209.6.96.65");
      result.source.should.equal("local");
      result.vpn.should.equal(false);
      result.datacenter.should.equal(false);
      result.isVpnOrHosting.should.equal(false);
      result.asn.number.should.equal(6079);
      result.geo.country.should.equal("US");
    });

    it("does not flag Cyber Internet Pakistan as VPN/hosting", async function () {
      const result = await ipReputation.classify("144.48.133.138");
      result.source.should.equal("local");
      result.vpn.should.equal(false);
      result.datacenter.should.equal(false);
      result.isVpnOrHosting.should.equal(false);
      result.asn.number.should.equal(9541);
      result.geo.country.should.equal("PK");
    });

    it("normalizes IPv4-mapped IPv6 addresses before lookup", async function () {
      const mapped = await ipReputation.classify("::ffff:172.56.104.49");
      mapped.ip.should.equal("172.56.104.49");
      mapped.source.should.equal("local");
      mapped.asn.number.should.equal(21928);
      mapped.geo.country.should.equal("US");
    });
  });
});
