const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const root = "/tmp/opencode/role-popover-color-browser";
const mime = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".webp": "image/webp",
};

async function main() {
  assert.ok(process.env.PLAYWRIGHT_MODULE, "Set PLAYWRIGHT_MODULE");
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(
      new URL(req.url, "http://localhost").pathname,
    );
    let file = path.resolve(root, "." + pathname);
    if (
      !file.startsWith(root + path.sep) ||
      !fs.existsSync(file) ||
      fs.statSync(file).isDirectory()
    ) {
      file = path.join(root, "index.html");
    }
    res.setHeader(
      "Content-Type",
      mime[path.extname(file)] || "application/octet-stream",
    );
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH }
      : {}),
  });

  try {
    const page = await browser.newPage({ viewport: { width: 500, height: 500 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin + "/");
    await page.waitForFunction(() => window.__rolePopoverReady);

    const link = page.locator(".mui-popover-title").locator("..");
    const icon = page.getByTestId("role-icon");
    const styles = async () => ({
      linkOpacity: await link.evaluate((el) => getComputedStyle(el).opacity),
      iconOpacity: await icon.evaluate((el) => getComputedStyle(el).opacity),
      iconFilter: await icon.evaluate((el) => getComputedStyle(el).filter),
      iconBackground: await icon.evaluate(
        (el) => getComputedStyle(el).backgroundImage,
      ),
    });

    const before = await styles();
    assert.equal(before.linkOpacity, "1");
    assert.equal(before.iconOpacity, "1");
    assert.equal(before.iconFilter, "none");
    assert.match(before.iconBackground, /^url\(/);

    await link.hover();
    const after = await styles();
    assert.deepEqual(after, before, "hovering the title link must not change the icon");
    assert.deepEqual(errors, []);
    console.log("PASS role popover icon keeps its normal color on hover");
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
