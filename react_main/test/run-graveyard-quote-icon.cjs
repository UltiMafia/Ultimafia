// Browser regression for graveyard chat quote icons: dead content should keep
// its quote icons in the dead red (#bd4c4c), not the sender's custom text color.
//
//   npx rsbuild build --config rsbuild.graveyard-quote-icon-test.config.ts
//   PLAYWRIGHT_MODULE=/path/to/playwright node test/run-graveyard-quote-icon.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

async function main() {
  assert.ok(process.env.PLAYWRIGHT_MODULE, "Set PLAYWRIGHT_MODULE");
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const directory = path.resolve(
    process.argv[2] || "/tmp/ultimafia-graveyard-quote-icon-browser",
  );
  assert.ok(
    fs.existsSync(path.join(directory, "index.html")),
    "Build the graveyard quote icon fixture first.",
  );

  const mime = {
    ".html": "text/html",
    ".js": "application/javascript",
    ".css": "text/css",
    ".png": "image/png",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
  };
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    let filename = path.resolve(directory, "." + pathname);
    if (
      !filename.startsWith(directory + path.sep) ||
      !fs.existsSync(filename) ||
      fs.statSync(filename).isDirectory()
    ) {
      filename = path.join(directory, "index.html");
    }
    res.writeHead(200, {
      "Content-Type": mime[path.extname(filename)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    fs.createReadStream(filename).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROMIUM_PATH
        ? { executablePath: process.env.CHROMIUM_PATH }
        : {}),
    });
    const errors = [];
    const page = await browser.newPage({ viewport: { width: 900, height: 400 } });
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin + "/");
    await page.waitForFunction(() => window.__graveyardQuoteIconReady);

    const iconBackground = (testId) =>
      page
        .locator(`[data-testid="${testId}"]`)
        .evaluate((el) => getComputedStyle(el, "::before").backgroundColor);

    assert.equal(await iconBackground("dead-quote-left"), "rgb(189, 76, 76)");
    assert.equal(await iconBackground("dead-quote-right"), "rgb(189, 76, 76)");
    assert.equal(await iconBackground("alive-quote-left"), "rgb(144, 163, 235)");

    const deadContent = await page
      .locator('[data-testid="dead-content"]')
      .evaluate((el) => {
        const style = getComputedStyle(el);
        return {
          color: style.color,
          textFillColor: style.webkitTextFillColor,
          backgroundClip: style.backgroundClip,
        };
      });
    assert.equal(deadContent.color, "rgb(189, 76, 76)");
    assert.equal(deadContent.backgroundClip, "text");
    assert.equal(deadContent.textFillColor, "rgba(0, 0, 0, 0)");

    assert.deepEqual(errors, []);
    console.log("PASS graveyard quote icons stay dead red with custom text colors");
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
