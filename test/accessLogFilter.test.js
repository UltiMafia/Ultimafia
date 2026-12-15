const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { isPrivateAccessPath } = require("../modules/accessLogFilter");

describe("fingerprint diagnostics access-log suppression", function () {
  it("matches only the diagnostics endpoint path", function () {
    assert.equal(isPrivateAccessPath("/api/mod/fingerprintDiagnostics"), true);
    assert.equal(isPrivateAccessPath("/api/mod/fingerprintDiagnostics/"), true);
    assert.equal(isPrivateAccessPath("/API/MOD/FINGERPRINTDIAGNOSTICS"), true);
    assert.equal(isPrivateAccessPath("/api/mod/fingerprintDiagnostics?userId=target&components=true"), true);
    assert.equal(isPrivateAccessPath("/api//mod/fingerprintDiagnostics?userId=target&components=true"), true);
    assert.equal(isPrivateAccessPath("/api/mod//fingerprintDiagnostics"), true);
    assert.equal(isPrivateAccessPath("//api/mod/fingerprintDiagnostics"), true);
    assert.equal(isPrivateAccessPath("/api/mod/./fingerprintDiagnostics/"), true);
    assert.equal(isPrivateAccessPath("/api/mod/fingerprintDiagnostics"), true);
    assert.equal(isPrivateAccessPath("/api/mod/actions"), false);
    assert.equal(isPrivateAccessPath("/api/mod/fingerprintDiagnosticsExtra"), false);
    assert.equal(isPrivateAccessPath("/api/mod/fingerprintDiagnostics/extra"), false);
    assert.equal(isPrivateAccessPath(""), false);
    assert.equal(isPrivateAccessPath(undefined), false);
  });

  it("is wired into Morgan and nginx access logging", function () {
    const root = path.join(__dirname, "..");
    const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
    assert.match(app, /skip:\s*\(req\)\s*=>\s*isPrivateAccessPath\(req\.path\)\s*\|\|\s*isPrivateAccessPath\(req\.originalUrl\)/);
    const nginx = fs.readFileSync(path.join(root, "react_main", "nginx.conf"), "utf8");
    const exempt = nginx.match(
      /location ~\* \^\/api\/mod\/fingerprintDiagnostics\/\?\$ \{[\s\S]*?access_log off;[\s\S]*?\}/g
    ) || [];
    assert.ok(exempt.some((block) => /proxy_pass\s+http:\/\/backend:3000/.test(block)));
    assert.ok(exempt.some((block) => /return 301 https:\/\/\$host\$request_uri/.test(block)));
    assert.ok(exempt.length >= 2);
  });
});
