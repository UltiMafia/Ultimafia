const assert = require("node:assert/strict");
const {
  normalizeIP,
  isTrustedProxy,
  resolveClientIP,
} = require("../modules/clientIp");

describe("client IP resolution", function () {
  it("normalizes valid addresses and rejects junk", function () {
    assert.equal(normalizeIP(" 203.0.113.5 "), "203.0.113.5");
    assert.equal(normalizeIP("::ffff:203.0.113.5"), "203.0.113.5");
    assert.equal(normalizeIP("[::1]"), "::1");
    assert.equal(normalizeIP("2001:db8::1"), "2001:db8::1");
    assert.equal(normalizeIP("not-an-ip"), null);
    assert.equal(normalizeIP("1.2.3.4; DROP"), null);
    assert.equal(normalizeIP({ $ne: null }), null);
    assert.equal(normalizeIP(""), null);
  });

  it("treats loopback and private networks as trusted proxies only", function () {
    for (const ip of ["127.0.0.1", "::1", "10.1.2.3", "172.18.0.3", "192.168.1.20", "::ffff:172.17.0.2"]) {
      assert.equal(isTrustedProxy(ip), true, ip);
    }
    for (const ip of ["203.0.113.5", "172.56.108.10", "8.8.8.8", "2001:db8::1"]) {
      assert.equal(isTrustedProxy(ip), false, ip);
    }
  });

  it("ignores forwarding headers from a direct public client", function () {
    const req = {
      headers: {
        "x-forwarded-for": "172.56.108.10",
        "x-real-ip": "172.56.108.11",
        "cf-connecting-ip": "172.56.108.12",
      },
      connection: { remoteAddress: "::ffff:203.0.113.7" },
    };
    assert.equal(resolveClientIP(req), "203.0.113.7");
  });

  it("reads the rightmost untrusted hop from a trusted proxy", function () {
    const req = {
      headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.9, 10.0.0.2" },
      connection: { remoteAddress: "172.18.0.3" },
    };
    assert.equal(resolveClientIP(req), "203.0.113.9");
  });

  it("skips malformed forwarded entries and falls back to the proxy hop", function () {
    assert.equal(
      resolveClientIP({
        headers: { "x-forwarded-for": "garbage, 198.51.100.4" },
        connection: { remoteAddress: "172.18.0.3" },
      }),
      "198.51.100.4"
    );
    assert.equal(
      resolveClientIP({
        headers: { "x-forwarded-for": "garbage, not-an-ip" },
        connection: { remoteAddress: "172.18.0.3" },
      }),
      "172.18.0.3"
    );
  });

  it("uses X-Real-IP only from a trusted proxy when no forwarded chain is present", function () {
    assert.equal(
      resolveClientIP({
        headers: { "x-real-ip": "198.51.100.8" },
        connection: { remoteAddress: "127.0.0.1" },
      }),
      "198.51.100.8"
    );
  });

  it("uses the rightmost valid forwarded address when the fixture has no socket", function () {
    assert.equal(
      resolveClientIP({
        headers: { "x-forwarded-for": "6.6.6.6, 198.51.100.30" },
        connection: {},
      }),
      "198.51.100.30"
    );
  });
});
