// Browser regression for page loading placeholders:
//   - route placeholders match the skeletons shown while fetching page data
//   - the Forum Activity skeleton matches its loaded panel height
//
//   npx rsbuild build --config rsbuild.page-loading-test.config.ts
//   PLAYWRIGHT_MODULE=/path/to/playwright node test/run-page-loading.cjs
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const forumCategories = [
  {
    id: "cat",
    name: "Category",
    boards: [
      {
        id: "board",
        name: "Board",
        newestThreads: [
          { id: "t1", title: "Newest fixture thread", postDate: Date.now() - 60000, author: { id: "u1", name: "Alice", avatar: false } },
        ],
        recentReplies: Array.from({ length: 5 }, (_, index) => ({
          id: `r${index + 1}`,
          postDate: Date.now() - (index + 1) * 60000,
          thread: { id: "t1", title: `Fixture reply ${index + 1}` },
          author: { id: `u${index + 1}`, name: `User ${index + 1}`, avatar: false },
        })),
      },
    ],
  },
];

async function main() {
  if (!process.env.PLAYWRIGHT_MODULE)
    throw new Error("Set PLAYWRIGHT_MODULE to an isolated Playwright installation.");
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const directory = path.resolve(process.argv[2] || "/tmp/ultimafia-page-loading-browser");
  if (!fs.existsSync(path.join(directory, "index.html")))
    throw new Error("Build the page loading fixture first.");
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    let filename = path.resolve(directory, "." + pathname);
    if (!filename.startsWith(directory + path.sep) || !fs.existsSync(filename) || fs.statSync(filename).isDirectory())
      filename = path.join(directory, "index.html");
    const type = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp" }[path.extname(filename)] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    fs.createReadStream(filename).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser;
  const failures = [];
  const passes = [];
  const check = (ok, name, detail) => (ok ? passes : failures).push(`${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
  try {
    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    let forumRequests = 0;
    let categories = forumCategories;
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/forums/categories") {
        forumRequests += 1;
        await new Promise((resolve) => setTimeout(resolve, 500));
        return route.fulfill({ contentType: "application/json", body: JSON.stringify(categories) });
      }
      if (url.protocol === "data:" || url.hostname === "127.0.0.1") return route.continue();
      return route.abort();
    });

    async function geometry(view, path = "/") {
      await page.goto(`${base}${path}?view=${view}`);
      await page.waitForFunction(() => window.__pageLoadingReady === true);
      return page.locator('[data-testid="slot"] > *').first().evaluate((el) => ({
        height: el.getBoundingClientRect().height,
        rows: Array.from(el.querySelectorAll(".MuiSkeleton-root"), (row) => [
          row.offsetLeft, row.offsetTop, row.offsetWidth, row.offsetHeight,
        ]),
      }));
    }
    const expected = {};
    for (const view of ["page", "profile", "family"]) {
      const layout = await geometry(view);
      expected[view] = JSON.stringify(layout);
      check(layout.height >= 900 && layout.rows.length, `${view} reserves a viewport-height page area`, layout.height);
    }
    for (const [path, view] of Object.entries({
      "/user": "profile",
      "/user/settings123": "profile",
      "/user/family/example": "family",
      "/user/settings/profile": "page",
      "/user/shop": "page",
      "/play/host": "page",
    })) {
      const layout = await geometry("loading", path);
      check(JSON.stringify(layout) === expected[view], `${path} matches ${view} placeholders`);
    }

    await page.goto(`${base}/?view=forums`, { waitUntil: "domcontentloaded" });
    const panel = page.locator('[data-testid="slot"] > *').first();
    await panel.waitFor();
    const skeletonHeight = await panel.evaluate((el) => el.getBoundingClientRect().height);
    await page.getByText("Fixture reply 5").waitFor({ timeout: 5000 });
    const loadedHeight = await panel.evaluate((el) => el.getBoundingClientRect().height);
    check(forumRequests >= 1, "forum activity fetched", forumRequests);
    check(Math.abs(skeletonHeight - loadedHeight) <= 1, "forum activity skeleton matches loaded height", { skeletonHeight, loadedHeight });
    const board = forumCategories[0].boards[0];
    for (const count of [1, 0]) {
      categories = [{ boards: [{ recentReplies: board.recentReplies.slice(0, count) }] }];
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByText(count ? "Fixture reply 1" : "No recent replies.").waitFor({ timeout: 5000 });
      const height = await panel.evaluate((el) => el.getBoundingClientRect().height);
      check(Math.abs(skeletonHeight - height) <= 1, `forum height with ${count} replies and no threads`, height);
    }
    for (const width of [1080, 390]) {
      await page.setViewportSize({ width, height: 850 });
      let release;
      let pending = new Promise((resolve) => { release = resolve; });
      let fail = false;
      const endpoint = "**/api/site-activity/**";
      await page.route(endpoint, async (route) => {
        const url = new URL(route.request().url());
        const period = url.searchParams.get("window");
        if (period === "7d") await pending;
        if (fail) return route.fulfill({ status: 503, json: {} });
        const count = { "24h": 123, "7d": 456, "30d": 789 }[period];
        const summary = Object.fromEntries([
          "gamesHosted", "dau", "newSignups", "commentsCreated", "threadsCreated",
          "setupsEdited", "reportsFiled", "modActionsTaken",
        ].map((key) => [key, count]));
        const games = {
          gameTypes: [{ label: "mafia", count }],
          mafiaGames: [{ label: "ranked", count }],
          topSetups: Array.from({ length: 8 }, (_, i) => ({
            setupId: `s${i}`, name: `Example setup ${i}`, count: 10,
          })),
        };
        return route.fulfill({ json: url.pathname.endsWith("/summary") ? summary : games });
      });
      await page.goto(`${base}/?view=metrics`);
      const loaded = (value) => page.locator("dd").first().getByText(value).waitFor({ timeout: 5000 });
      await loaded("123");
      const height = () => panel.evaluate((el) => el.getBoundingClientRect().height);
      const before = await height();
      const request = page.waitForRequest("**/api/site-activity/summary?window=7d");
      await page.getByRole("button", { name: "7 days" }).click();
      await request;
      const during = await height();
      const animations = await panel.locator('.MuiSkeleton-root, [role="progressbar"]').count();
      const selected = () => panel.locator('button[aria-pressed="true"]').textContent();
      const unchanged = await selected() === "24 hours" && await panel.locator("dd").first().textContent() === "123";
      release();
      await loaded("456");
      check(before === during && !animations && unchanged && await selected() === "7 days",
        `metrics switch numbers and timeframe together at ${width}px`, { before, during, animations });
      if (width === 1080) {
        fail = true;
        await page.getByRole("button", { name: "24 hours" }).click();
        await page.getByText("Could not load metrics.").waitFor();
        fail = false;
        await page.getByRole("button", { name: "Retry" }).click();
        await loaded("123");
        check(await page.locator("dd").count() === 8, "metrics retry restores all counters");

        pending = new Promise((resolve) => { release = resolve; });
        const slow = page.waitForRequest("**/api/site-activity/summary?window=7d");
        await page.getByRole("button", { name: "7 days" }).click();
        await slow;
        await page.getByRole("button", { name: "30 days" }).click();
        await loaded("789");
        release();
        await page.waitForLoadState("networkidle");
        check(await page.locator("dd").first().textContent() === "789", "late metrics cannot replace the latest period");
      }
      await page.unroute(endpoint);
    }
    check(errors.length === 0, "no page errors", errors);
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
  for (const pass of passes) console.log("PASS " + pass);
  for (const failure of failures) console.log("FAIL " + failure);
  console.log(`${passes.length} passed, ${failures.length} failed`);
  if (failures.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
