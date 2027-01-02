// Browser regression + screenshot fixture for provisional skill ratings on the
// profile rating card and the in-game miniprofile card.
//
//   npx rsbuild build --config rsbuild.provisional-rating-test.config.ts
//   PLAYWRIGHT_MODULE=/path/to/playwright node test/run-provisional-rating.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

async function main() {
  assert.ok(process.env.PLAYWRIGHT_MODULE, "Set PLAYWRIGHT_MODULE");
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const directory = path.resolve(
    process.argv[2] || "/tmp/ultimafia-provisional-rating",
  );
  assert.ok(
    fs.existsSync(path.join(directory, "index.html")),
    "Build the provisional rating fixture first.",
  );

  const mime = {
    ".html": "text/html",
    ".js": "application/javascript",
    ".css": "text/css",
    ".png": "image/png",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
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
    for (const theme of ["dark", "light"]) {
      const page = await browser.newPage({
        viewport: { width: 900, height: 520 },
        deviceScaleFactor: 2,
      });
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${origin}/?theme=${theme}`);
      await page.waitForFunction(() => window.__provisionalRatingReady);

      const profileCard = page.locator('[data-testid="skill-rating-card"]');
      await profileCard.waitFor();
      assert.equal(await profileCard.getAttribute("data-provisional"), "true");
      const profileText = await profileCard.innerText();
      for (const text of [
        "Provisional Rating",
        "60/100 games",
        "Ranking Score: 29.25",
        "Provisional until 100 rated games",
        "31.5",
        "4.5",
        "60 games played",
      ]) {
        assert.ok(profileText.includes(text), `profile card missing: ${text}`);
      }

      const mini = page.locator('[data-testid="miniprofile-skill-rating"]');
      await mini.waitFor();
      assert.equal(await mini.getAttribute("data-provisional"), "true");
      const miniText = await mini.innerText();
      for (const text of [
        "Provisional Rating",
        "Score: 29.3",
        "60/100 games",
      ]) {
        assert.ok(miniText.includes(text), `player card missing: ${text}`);
      }

      if (process.env.SCREENSHOT_DIR) {
        fs.mkdirSync(process.env.SCREENSHOT_DIR, { recursive: true });
        await page
          .locator('[data-testid="provisional-fixture"]')
          .screenshot({
            path: path.join(process.env.SCREENSHOT_DIR, `provisional-ratings-${theme}.png`),
          });
      }
      await page.close();
    }

    const edge = await browser.newPage({ viewport: { width: 1200, height: 700 } });
    edge.on("pageerror", (error) => errors.push(error.message));
    await edge.goto(`${origin}/?theme=dark&mode=edge`);
    await edge.waitForFunction(() => window.__provisionalRatingReady);
    assert.equal(
      await edge.locator('[data-testid="edge-zero"] [data-testid="miniprofile-skill-rating"]').count(),
      0,
      "zero-game player card should not show a rating"
    );
    assert.equal(
      await edge.locator('[data-testid="edge-hidden"] [data-testid="miniprofile-skill-rating"]').count(),
      0,
      "hidden-statistics player card should not show a rating"
    );
    const established = edge.locator(
      '[data-testid="edge-established"] [data-testid="miniprofile-skill-rating"]'
    );
    assert.equal(await established.getAttribute("data-provisional"), "false");
    const establishedText = await established.innerText();
    for (const text of ["Gold #12", "Score: 31.5"]) {
      assert.ok(establishedText.includes(text), `established card missing: ${text}`);
    }
    await edge.close();

    assert.deepEqual(errors, []);
    console.log("PASS provisional ratings are labelled on profile and player cards");
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
