// Browser regression for the phone top bar: with the DM button, hearts and
// avatar, every header item must stay inside the viewport at phone widths.
//
//   npx rsbuild build --config rsbuild.mobile-header-test.config.ts
//   PLAYWRIGHT_MODULE=/path/to/playwright node test/run-mobile-header.cjs
//
// Uses an isolated Playwright install (PLAYWRIGHT_MODULE; CHROMIUM_PATH is
// optional), serves the build and public/ on loopback and blocks every other
// request. SCREENSHOT_DIR saves screenshots.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

async function main() {
  assert.ok(process.env.PLAYWRIGHT_MODULE, "Set PLAYWRIGHT_MODULE");
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const { siteLink, visibleSiteNavigation } = await import("../src/lib/siteNavigation.js");
  const expectedLinks = visibleSiteNavigation({ loggedIn: true, groups: [] })
    .flatMap((section) => section.links)
    .map(({ path: href, label, icon }) => ({ href, label, icon }));
  const directory = path.resolve(
    process.argv[2] || "/tmp/ultimafia-mobile-header-browser",
  );
  const publicDir = path.resolve(__dirname, "../public");
  if (!fs.existsSync(path.join(directory, "index.html")))
    throw new Error("Build the mobile header fixture first.");

  const shots = process.env.SCREENSHOT_DIR;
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
    if (!fs.existsSync(filename) || fs.statSync(filename).isDirectory()) {
      const fromPublic = path.resolve(publicDir, "." + pathname);
      if (
        fromPublic.startsWith(publicDir + path.sep) &&
        fs.existsSync(fromPublic) &&
        !fs.statSync(fromPublic).isDirectory()
      ) {
        filename = fromPublic;
      } else if (path.extname(pathname)) {
        res.writeHead(404);
        return res.end();
      } else filename = path.join(directory, "index.html");
    } else if (!filename.startsWith(directory + path.sep)) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, {
      "Content-Type": mime[path.extname(filename)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    fs.createReadStream(filename).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;

  let passed = 0;
  let failed = 0;
  const check = (ok, name, detail) => {
    if (ok) passed++;
    else failed++;
    console.log(`${ok ? "ok" : "not ok"} - ${name}${detail ? `: ${detail}` : ""}`);
  };

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROMIUM_PATH
        ? { executablePath: process.env.CHROMIUM_PATH }
        : {}),
    });
    for (const width of [1440, 414, 390, 375, 360, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 844 } });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      await page.route("**/*", (route) => {
        const requestUrl = new URL(route.request().url());
        return requestUrl.origin === new URL(url).origin
          ? route.continue()
          : route.abort();
      });
      await page.goto(url);
      await page.waitForFunction(() => window.__ready);

      if (width === 1440) {
        const sidebar = page.locator("aside");
        for (const size of [240, 64]) {
          if (size === 64) await page.getByLabel("Collapse sidebar").click();
          await page.waitForFunction((w) => document.querySelector("aside")?.offsetWidth === w, size);
          if (size === 240) {
            const logoBox = await sidebar.locator('img[alt="Site logo"]').boundingBox();
            const toggleBox = await sidebar.getByLabel("Collapse sidebar").boundingBox();
            check(logoBox && logoBox.width >= 185, `${size}px sidebar: logo is larger than the 175px preset`,
              `${logoBox ? logoBox.width.toFixed(1) : "none"}px`);
            check(logoBox && toggleBox && logoBox.x + logoBox.width <= toggleBox.x + 0.5,
              `${size}px sidebar: logo clears the collapse control`,
              logoBox && toggleBox ? `logo ends ${logoBox.x + logoBox.width}, button starts ${toggleBox.x}` : "missing box");
          }
          const heart = sidebar.locator('a[href="/fame/competitive"] [data-icon="heart"]');
          check(await sidebar.locator('[data-icon="heart"], .fa-heart').count() === 1 && await heart.isVisible(),
            `${size}px sidebar: only the competitive balance is shown`);
          const bounds = await heart.boundingBox();
          check(bounds && bounds.x >= 0 && bounds.x + bounds.width <= size, `${size}px sidebar: heart fits`);
          check(await sidebar.getByLabel("Notifications").first().isVisible(), `${size}px sidebar: notifications visible`);
          check(await sidebar.locator('[data-testid="dm-button"] [data-icon="comment-dots"]').count() === 1,
            `${size}px sidebar: DM button uses the shared chat icon`);
          if (shots) {
            fs.mkdirSync(shots, { recursive: true });
            await sidebar.screenshot({ path: path.join(shots, `sidebar-${size}.png`) });
          }
        }
        const desktopLinks = await sidebar.locator('nav[aria-label="Site navigation"] a').evaluateAll((links) =>
          links.map((link) => ({
            href: new URL(link.href).pathname,
            label: link.getAttribute("aria-label"),
            icon: link.querySelector("[data-icon]")?.getAttribute("data-icon") || null,
          }))
        );
        check(JSON.stringify(desktopLinks) === JSON.stringify(expectedLinks),
          "desktop sidebar matches the shared navigation", JSON.stringify(desktopLinks));
        check(errors.length === 0, "sidebar: no page errors", errors.join("; "));
        await page.close();
        continue;
      }

      const layout = await page.evaluate(() => {
        const header = document.querySelector("header");
        const row = header.firstElementChild;
        const logo = header.querySelector('img[alt="Site logo"]');
        const dm = header.querySelector('[data-testid="dm-button"]');
        const avatar = header.querySelector(".avatar");
        const rect = (el) => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, width: r.width };
        };
        const heart = header.querySelector('a[href="/fame/competitive"] [data-icon="heart"]');
        const count = heart.closest("a").previousElementSibling;
        const range = document.createRange();
        range.selectNodeContents(count);
        const dividers = [...header.querySelectorAll('[role="separator"], hr')].map(rect);
        const left = Math.max(...dividers.map(d => d.right).filter(x => x <= rect(heart).left));
        const right = Math.min(...dividers.map(d => d.left).filter(x => x >= rect(heart).right));
        return {
          leftGap: rect(range).left - left,
          rightGap: right - rect(heart).right,
          viewport: document.documentElement.clientWidth,
          row: rect(row),
          logo: rect(logo),
          dm: rect(dm),
          avatar: rect(avatar),
          hearts: header.querySelectorAll('[data-icon="heart"], .fa-heart').length,
          competitive: !!heart,
        };
      });

      const label = `${width}px`;
      check(layout.hearts === 1 && layout.competitive, `${label}: only the competitive heart is shown`);
      check(Math.abs(layout.leftGap - layout.rightGap) < 2, `${label}: gold balance centered`,
        `${layout.leftGap}px left, ${layout.rightGap}px right`);
      check(layout.row.width <= layout.viewport + 0.5, `${label}: row fits viewport`, `${layout.row.width} <= ${layout.viewport}`);
      check(layout.avatar !== null, `${label}: avatar is rendered`);
      check(
        await page.locator('header [data-testid="dm-button"] [data-icon="comment-dots"]').count() === 1 &&
          await page.locator('header [data-testid="dm-button"] .fa-comment-dots').count() === 0,
        `${label}: DM button uses the shared chat icon`
      );
      if (layout.avatar) {
        check(
          layout.avatar.right <= layout.viewport + 0.5,
          `${label}: avatar inside viewport`,
          `right ${layout.avatar.right} <= ${layout.viewport}`,
        );
      }
      if (layout.logo) {
        check(layout.logo.width > 0, `${label}: logo keeps visible width`, `${layout.logo.width}px`);
      }
      await page.getByLabel("Menu", { exact: true }).click();
      const mobileLinks = await page.locator('[role="menu"] a').evaluateAll((links) =>
        links.map((link) => ({
          href: new URL(link.href).pathname,
          label: link.textContent.trim(),
          icon: link.querySelector("[data-icon]")?.getAttribute("data-icon") || null,
        }))
      );
      check(JSON.stringify(mobileLinks) === JSON.stringify(expectedLinks),
        `${label}: phone menu matches the shared navigation`, JSON.stringify(mobileLinks));
      await page.keyboard.press("Escape");
      const bottomTabs = await page.locator(".mobile-nav button").evaluateAll((buttons) =>
        buttons.map((button) => ({
          label: button.querySelector(".MuiBottomNavigationAction-label")?.textContent,
          icon: button.querySelector("[data-icon]")?.getAttribute("data-icon") || null,
        }))
      );
      const hostLink = siteLink("host");
      const expectedTabs = [
        { label: siteLink("games").label, icon: siteLink("games").icon },
        { label: hostLink.shortLabel || hostLink.label, icon: hostLink.icon },
        { label: siteLink("forums").label, icon: siteLink("forums").icon },
        { label: "Profile", icon: "user" },
      ];
      check(JSON.stringify(bottomTabs) === JSON.stringify(expectedTabs),
        `${label}: bottom bar matches the shared navigation`, JSON.stringify(bottomTabs));
      check(errors.length === 0, `${label}: no page errors`, errors.join("; "));
      if (shots) {
        fs.mkdirSync(shots, { recursive: true });
        await page.screenshot({ path: path.join(shots, `header-${width}.png`) });
      }
      await page.close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
