// Browser regression for the profile square avatar shape: comments, reports,
// leaderboards, etc. use the shared Avatar/NameWithAvatar components without
// threading an isSquare prop through every caller. Those components look up
// each user's profile shape once and explicit in-game overrides still win.
//
//   npx rsbuild build --config rsbuild.avatar-shape-test.config.ts
//   PLAYWRIGHT_MODULE=/path/to/playwright node test/run-avatar-shape.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

async function main() {
  assert.ok(process.env.PLAYWRIGHT_MODULE, "Set PLAYWRIGHT_MODULE");
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const directory = path.resolve(
    process.argv[2] || "/tmp/ultimafia-avatar-shape-browser",
  );
  assert.ok(
    fs.existsSync(path.join(directory, "index.html")),
    "Build the avatar shape fixture first.",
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
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on("pageerror", (error) => errors.push(error.message));

    let shapeRequests = 0;
    let requestedIds = [];
    await page.route("**/api/user/avatar-shapes*", async (route) => {
      shapeRequests++;
      const url = new URL(route.request().url());
      requestedIds = (url.searchParams.get("ids") || "").split(",").filter(Boolean);
      const squares = requestedIds.filter((id) =>
        id === "square-user" || id === "square-commenter"
      );
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ squares }),
      });
    });
    await page.route("**/api/user/guest-flags*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ guests: [] }),
      })
    );

    await page.goto(origin + "/");
    await page.waitForFunction(() => window.__avatarShapeReady);

    const readShape = (testId) =>
      page
        .locator(`[data-testid="${testId}"] .avatar`)
        .evaluate((el) => el.style.borderRadius);

    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="lookup-square"] .avatar')?.style
          .borderRadius === "0px",
      { timeout: 5000 }
    );

    assert.equal(await readShape("lookup-square"), "0px");
    assert.equal(await readShape("lookup-name"), "0px");
    assert.equal(await readShape("lookup-circle"), "50%");
    // Explicit in-game shapes win over the profile lookup.
    assert.equal(await readShape("explicit-circle"), "50%");
    assert.equal(await readShape("explicit-square"), "0px");

    assert.equal(shapeRequests, 1, "all lookup avatars should share one request");
    assert.deepEqual(
      requestedIds.slice().sort(),
      ["circle-user", "square-commenter", "square-user"]
    );

    assert.deepEqual(errors, []);
    console.log("PASS shared avatars follow the profile avatar shape");
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
