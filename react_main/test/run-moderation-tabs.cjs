// Browser regression for the moderation section navigation: the page must use
// the horizontal section tabs, filter them by staff permissions, and navigate
// between sections from the tabs.
//
//   npx rsbuild build --config rsbuild.moderation-tabs-test.config.ts
//   PLAYWRIGHT_MODULE=/path/to/playwright node test/run-moderation-tabs.cjs
//
// Uses an isolated Playwright install (PLAYWRIGHT_MODULE; CHROMIUM_PATH is
// optional), serves the build on loopback and blocks every other request.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const ALL_SECTIONS = [
  "Moderation Log",
  "Staff Handbook",
  "Volunteer",
  "Reports",
  "Competitive Management",
  "Flagged Intake",
  "GitHub Links",
  "Ban Appeals",
];
const PUBLIC_SECTIONS = ["Moderation Log", "Staff Handbook", "Volunteer"];

async function main() {
  if (!process.env.PLAYWRIGHT_MODULE)
    throw new Error(
      "Set PLAYWRIGHT_MODULE to an isolated Playwright installation.",
    );
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const directory = path.resolve(
    process.argv[2] || "/tmp/ultimafia-moderation-tabs-browser",
  );
  if (!fs.existsSync(path.join(directory, "index.html")))
    throw new Error("Build the moderation tabs fixture first.");
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(
      new URL(req.url, "http://localhost").pathname,
    );
    let filename = path.resolve(directory, "." + pathname);
    if (
      !filename.startsWith(directory + path.sep) ||
      !fs.existsSync(filename) ||
      fs.statSync(filename).isDirectory()
    ) {
      filename = path.join(directory, "index.html");
    }
    const type =
      {
        ".html": "text/html",
        ".js": "application/javascript",
        ".css": "text/css",
      }[path.extname(filename)] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    fs.createReadStream(filename).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const results = [];
  const check = (name, fn) => {
    try {
      fn();
      results.push(["PASS", name]);
    } catch (e) {
      results.push(["FAIL", `${name}: ${e.message}`]);
    }
  };
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROMIUM_PATH
        ? { executablePath: process.env.CHROMIUM_PATH }
        : {}),
    });
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => {
      const u = new URL(route.request().url());
      if (u.pathname === "/api/mod/banAppeals/access")
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ allowed: true }),
        });
      if (u.protocol === "data:" || u.hostname === "127.0.0.1")
        return route.continue();
      errors.push("blocked external request " + u.origin);
      return route.abort();
    });

    const sectionTabs = () =>
      page.evaluate(() => ({
        labels: [...document.querySelectorAll('[role="tab"]')].map((tab) =>
          tab.textContent.trim(),
        ),
        selected:
          document
            .querySelector('[role="tab"][aria-selected="true"]')
            ?.textContent.trim() ?? null,
        section:
          document.querySelector("[data-section]")?.dataset.section ?? null,
        sidebar: !!document.querySelector(
          'nav[aria-label="Moderation sections"]',
        ),
      }));

    await page.goto(url + "/policy/moderation?perms=full");
    await page.waitForFunction(
      () =>
        window.__moderationTabsReady &&
        [...document.querySelectorAll('[role="tab"]')].some(
          (tab) => tab.textContent.trim() === "Ban Appeals",
        ),
      null,
      { timeout: 10000 },
    );
    const full = await sectionTabs();
    check("full staff view uses horizontal section tabs", () => {
      assert.equal(full.sidebar, false);
      assert.equal(full.labels.length, ALL_SECTIONS.length);
    });
    check("full staff view lists every moderation section in order", () =>
      assert.deepEqual(full.labels, ALL_SECTIONS),
    );
    check("default route selects Moderation Log", () => {
      assert.equal(full.selected, "Moderation Log");
      assert.equal(full.section, "log");
    });

    await page.getByRole("tab", { name: "Reports" }).click();
    await page.waitForURL("**/policy/moderation/reports");
    await page.waitForFunction(
      () => document.querySelector("[data-section]")?.dataset.section === "reports",
    );
    const reports = await sectionTabs();
    check("clicking a tab opens its section and selects it", () => {
      assert.equal(reports.section, "reports");
      assert.equal(reports.selected, "Reports");
    });

    await page.getByRole("tab", { name: "Staff Handbook" }).click();
    await page.waitForURL("**/policy/moderation/handbook");
    await page.waitForFunction(
      () =>
        document.querySelector("[data-section]")?.dataset.section === "handbook",
    );
    const handbook = await sectionTabs();
    check("tabs keep the horizontal section navigation", () => {
      assert.equal(handbook.sidebar, false);
      assert.deepEqual(handbook.labels, ALL_SECTIONS);
      assert.equal(handbook.selected, "Staff Handbook");
    });

    await page.goto(url + "/policy/moderation?perms=public");
    await page.waitForFunction(() => window.__moderationTabsReady);
    await page.waitForFunction(
      () => document.querySelectorAll('[role="tab"]').length === 3,
    );
    const limited = await sectionTabs();
    check("permission filtering keeps only public sections", () => {
      assert.deepEqual(limited.labels, PUBLIC_SECTIONS);
      assert.equal(limited.sidebar, false);
    });

    await page.goto(url + "/policy/moderation/reports?perms=public");
    await page.waitForFunction(() => window.__moderationTabsReady);
    await page.getByText("Log in to view reports").waitFor({ timeout: 5000 });
    const guestSectionCount = await page.locator("[data-section]").count();
    const guestText = await page.locator("body").innerText();
    check("guest restricted moderation section shows a sign-in screen", () => {
      assert.equal(new URL(page.url()).pathname, "/policy/moderation/reports");
      assert.equal(guestSectionCount, 0);
      assert.ok(guestText.includes("The moderation reports queue is only available to signed-in moderators."));
    });

    await page.goto(url + "/policy/moderation/reports?perms=loggedin");
    await page.waitForFunction(() => window.__moderationTabsReady);
    await page.getByText("Moderator access required").waitFor({ timeout: 5000 });
    const memberSectionCount = await page.locator("[data-section]").count();
    const memberText = await page.locator("body").innerText();
    check("signed-in member without permission sees an access screen", () => {
      assert.equal(new URL(page.url()).pathname, "/policy/moderation/reports");
      assert.equal(memberSectionCount, 0);
      assert.ok(memberText.includes("You don't have permission to view the reports queue."));
      assert.ok(memberText.toLowerCase().includes("open moderation log"));
    });

    check("no page errors or external requests", () =>
      assert.deepEqual(errors, []),
    );
  } finally {
    if (browser) await browser.close();
    server.close();
  }
  for (const [status, name] of results) console.log(`${status} ${name}`);
  const failed = results.filter(([s]) => s === "FAIL").length;
  console.log(`${results.length - failed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
