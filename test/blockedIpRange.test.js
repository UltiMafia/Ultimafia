const assert = require("node:assert/strict");
const {
  BLOCKED_IPV4_RANGES,
  isBlockedIP,
  ipInCidr,
} = require("../modules/blockedIpRange");

describe("blocked IP ranges", function () {
  it("covers exactly 172.56.104.0 - 172.56.109.255", function () {
    assert.deepEqual(BLOCKED_IPV4_RANGES, ["172.56.104.0/22", "172.56.108.0/23"]);
    for (const ip of [
      "172.56.104.0",
      "172.56.105.1",
      "172.56.107.255",
      "172.56.108.0",
      "172.56.109.255",
      "::ffff:172.56.106.9",
    ]) {
      assert.equal(isBlockedIP(ip), true, ip);
    }
    for (const ip of [
      "172.56.103.255",
      "172.56.110.0",
      "172.56.108.256",
      "203.0.113.5",
      "2001:db8::1",
      "",
      null,
    ]) {
      assert.equal(isBlockedIP(ip), false, String(ip));
    }
  });

  it("matches single-address CIDRs", function () {
    assert.equal(ipInCidr("203.0.113.5", "203.0.113.5/32"), true);
    assert.equal(ipInCidr("203.0.113.6", "203.0.113.5/32"), false);
  });
});
