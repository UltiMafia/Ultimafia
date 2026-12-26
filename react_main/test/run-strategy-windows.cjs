// Build rsbuild.strategy-windows-test.config.ts first
// (npm run test:strategy-windows:browser does both). Uses an isolated Playwright
// installation via PLAYWRIGHT_MODULE; PLAYWRIGHT_BROWSERS_PATH is passed through.
// BROWSERS defaults to chromium. CHROMIUM_PATH optionally selects a system
// Chrome. No backend is needed: the harness answers the strategy API itself.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const TITLE_BAR = 44;
const MIN_WIDTH = 280;
const MIN_HEIGHT = 200;

function near(actual, expected, tolerance, label) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label}: expected ~${expected}, got ${actual}`
  );
}

async function main() {
  assert.ok(process.env.PLAYWRIGHT_MODULE, "Set PLAYWRIGHT_MODULE");
  const playwright = require(process.env.PLAYWRIGHT_MODULE);
  const directory = path.resolve(
    process.argv[2] || "/tmp/opencode/ultimafia-strategy-windows-browser"
  );
  // The harness links the site's icon font from public/ (see the rsbuild
  // config), which is not part of the built bundle.
  const publicDir = path.resolve(__dirname, "../public");
  const server = http.createServer((req, res) => {
    let pathname = new URL(req.url, "http://localhost").pathname;
    if (pathname.startsWith("/public-assets/")) {
      const asset = path.resolve(
        process.env.PUBLIC_DIR || publicDir,
        "." + pathname.slice("/public-assets".length)
      );
      const type = { ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf" };
      res.setHeader("Content-Type", type[path.extname(asset)] || "application/octet-stream");
      fs.createReadStream(asset).on("error", () => res.writeHead(404).end()).pipe(res);
      return;
    }
    const filename = path.resolve(directory, "." + pathname);
    if (filename !== directory && !filename.startsWith(directory + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    const file =
      fs.existsSync(filename) && fs.statSync(filename).isFile()
        ? filename
        : path.join(directory, "index.html");
    const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
    res.setHeader("Content-Type", mime[path.extname(file)] || "application/octet-stream");
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  let checks = 0;

  async function drag(page, from, to, steps = 10) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps });
    await page.mouse.up();
  }

  try {
    for (const engine of (process.env.BROWSERS || "chromium").split(",")) {
      const browser = await playwright[engine].launch({
        headless: true,
        ...(engine === "chromium" && process.env.CHROMIUM_PATH
          ? { executablePath: process.env.CHROMIUM_PATH }
          : {}),
      });
      try {
        // ---- Desktop: pop out, drag, resize, stack, collapse, persist ----
        const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
        const errors = [];
        page.on("pageerror", (error) => {
          errors.push(error.message);
          console.error(error);
        });
        page.on("console", (message) => {
          if (message.type() === "error") errors.push(message.text());
        });
        await page.route("**/*", (route) =>
          new URL(route.request().url()).origin === new URL(url).origin
            ? route.continue()
            : route.abort()
        );

        await page.goto(url);
        await page.waitForFunction(() => window.__strategyWindowsReady);
        await page.evaluate(() => sessionStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.__strategyWindowsReady);

        // The guides are in the panel, and each panel offers a pop-out.
        await page.locator("[data-testid=strategy-popout]").first().waitFor();
        assert.equal(
          await page.locator("[data-testid=strategy-popout]").count(),
          2,
          "desktop: one pop-out button per guide panel"
        );
        assert.equal(
          await page.locator("[data-testid=strategy-window]").count(),
          0,
          "desktop: no floating window before the button is pressed"
        );
        checks += 2;

        const guidePanel = page.getByTestId("panel-open");
        const firstGuide = guidePanel.getByTestId("strategy-row").filter({ hasText: "Vote on day one" });
        await firstGuide.waitFor();
        const guideBody = guidePanel.locator(".md-paragraph");
        assert.equal(await guideBody.count(), 0, "closed guides must not mount Markdown");
        await firstGuide.click();
        await guideBody.getByText("Pressure", { exact: true }).waitFor();
        assert.equal(await guideBody.count(), 1, "only the open guide mounts Markdown");
        await firstGuide.click();
        await guideBody.waitFor({ state: "detached" });
        await firstGuide.click();
        await guideBody.getByText("Pressure", { exact: true }).waitFor();
        await firstGuide.click();
        await guideBody.waitFor({ state: "detached" });
        checks += 4;

        // Pop out the first panel's guides.
        await page.locator("[data-testid=strategy-popout]").first().click();
        const win = page.locator("[data-testid=strategy-window]");
        await win.waitFor();
        assert.equal(await win.count(), 1, "desktop: one window after one pop-out");
        assert.equal(
          (await page.locator("[data-testid=strategy-window-title]").first().innerText()).trim(),
          "Open Roles 12P",
          "desktop: the window names the setup"
        );
        await win.getByText("Vote on day one").first().waitFor();
        checks += 3;

        // Pressing the same panel's button again focuses instead of duplicating.
        await page.locator("[data-testid=strategy-popout]").first().click();
        assert.equal(await win.count(), 1, "desktop: no duplicate window for one setup");
        checks += 1;

        // Drag by the title bar.
        let box = await win.boundingBox();
        const bar = await page.locator("[data-testid=strategy-window-titlebar]").first().boundingBox();
        await drag(
          page,
          { x: bar.x + 40, y: bar.y + bar.height / 2 },
          { x: bar.x + 160, y: bar.y + bar.height / 2 + 70 }
        );
        let moved = await win.boundingBox();
        near(moved.x - box.x, 120, 2, "desktop: drag moves the window right");
        near(moved.y - box.y, 70, 2, "desktop: drag moves the window down");
        checks += 2;

        // Dragging past the edge keeps the window on screen.
        const bar2 = await page.locator("[data-testid=strategy-window-titlebar]").first().boundingBox();
        await drag(
          page,
          { x: bar2.x + 40, y: bar2.y + bar2.height / 2 },
          { x: -400, y: -400 }
        );
        const clamped = await win.boundingBox();
        assert.equal(Math.round(clamped.x), 4, "desktop: window clamps at the left edge");
        assert.equal(Math.round(clamped.y), 4, "desktop: window clamps at the top edge");
        checks += 2;

        // Resize from the bottom-right corner.
        box = await win.boundingBox();
        const corner = await page.locator("[data-testid=strategy-window-resize]").first().boundingBox();
        await drag(
          page,
          { x: corner.x + corner.width / 2, y: corner.y + corner.height / 2 },
          { x: corner.x + corner.width / 2 + 140, y: corner.y + corner.height / 2 + 90 }
        );
        const bigger = await win.boundingBox();
        near(bigger.width - box.width, 140, 2, "desktop: resize widens the window");
        near(bigger.height - box.height, 90, 2, "desktop: resize heightens the window");
        checks += 2;

        // ...and it cannot be shrunk below the minimum or past the viewport.
        const corner2 = await page.locator("[data-testid=strategy-window-resize]").first().boundingBox();
        await drag(
          page,
          { x: corner2.x + corner2.width / 2, y: corner2.y + corner2.height / 2 },
          { x: corner2.x - 900, y: corner2.y - 900 }
        );
        const smallest = await win.boundingBox();
        assert.equal(Math.round(smallest.width), MIN_WIDTH, "desktop: minimum width");
        assert.equal(Math.round(smallest.height), MIN_HEIGHT, "desktop: minimum height");
        checks += 2;

        // A second setup opens a second window, on top; clicking the first
        // brings it forward.
        await page.locator("[data-testid=strategy-popout]").nth(1).click();
        await page.waitForFunction(
          () => document.querySelectorAll("[data-testid=strategy-window]").length === 2
        );
        // Windows are tracked by setup id: raising one reorders the DOM.
        const windowFor = (setupId) =>
          page.locator(`[data-testid=strategy-window][data-setup-id="${setupId}"]`);
        const zIndexOf = async (setupId) =>
          Number(
            await windowFor(setupId).evaluate((el) => getComputedStyle(el).zIndex)
          );
        assert.ok(
          (await zIndexOf("setupRandom")) > (await zIndexOf("setupOpen")),
          "desktop: the newest window is on top"
        );
        await windowFor("setupOpen")
          .locator("[data-testid=strategy-window-titlebar]")
          .click();
        assert.ok(
          (await zIndexOf("setupOpen")) > (await zIndexOf("setupRandom")),
          "desktop: clicking a window raises it above the other"
        );
        checks += 3;

        // Collapse hides the body but keeps the title bar.
        const openWin = page.locator("[data-testid=strategy-window]").first();
        const openBox = await openWin.boundingBox();
        await openWin.locator("[data-testid=strategy-window-collapse]").click();
        const collapsedBox = await openWin.boundingBox();
        assert.equal(
          Math.round(collapsedBox.height),
          TITLE_BAR,
          "desktop: collapsing leaves just the title bar"
        );
        assert.ok(openBox.height > TITLE_BAR, "desktop: the window had a body to collapse");
        assert.equal(
          await openWin.locator("[data-testid=strategy-window-body]").isVisible(),
          false,
          "desktop: the guide list is hidden while collapsed"
        );
        await openWin.locator("[data-testid=strategy-window-collapse]").click();
        assert.equal(
          await openWin.locator("[data-testid=strategy-window-body]").isVisible(),
          true,
          "desktop: expanding brings the guide list back"
        );
        checks += 4;

        // Geometry and open windows survive a reload.
        const beforeReload = await win.first().boundingBox();
        await page.reload();
        await page.waitForFunction(() => window.__strategyWindowsReady);
        await page.locator("[data-testid=strategy-window]").first().waitFor();
        assert.equal(
          await page.locator("[data-testid=strategy-window]").count(),
          2,
          "desktop: both windows come back after a reload"
        );
        const afterReload = await page
          .locator("[data-testid=strategy-window]")
          .first()
          .boundingBox();
        near(afterReload.x, beforeReload.x, 2, "desktop: position restored");
        near(afterReload.y, beforeReload.y, 2, "desktop: position restored (y)");
        near(afterReload.width, beforeReload.width, 2, "desktop: size restored");
        checks += 4;

        // Closing removes the window and forgets it.
        await page
          .locator("[data-testid=strategy-window]")
          .nth(1)
          .locator("[data-testid=strategy-window-close]")
          .click();
        await page.waitForFunction(
          () => document.querySelectorAll("[data-testid=strategy-window]").length === 1
        );
        const stored = await page.evaluate(() =>
          JSON.parse(sessionStorage.getItem("strategyWindows") || "[]")
        );
        assert.equal(stored.length, 1, "desktop: the closed window is gone from storage");
        checks += 2;

        if (process.env.SCREENSHOT_DIR) {
          await page.screenshot({
            path: path.join(process.env.SCREENSHOT_DIR, `strategies-desktop-${engine}.png`),
          });
        }

        assert.deepEqual(errors, [], `${engine}: no page errors`);
        checks += 1;
        console.log(`ok ${engine} desktop: pop-out, drag, clamp, resize, stack, collapse, reload, close`);
        await page.close();

        // ---- Mobile: guides under the Info tab, no pop-out buttons ----
        const phone = await browser.newPage({ viewport: { width: 390, height: 800 } });
        const phoneErrors = [];
        phone.on("pageerror", (error) => {
          phoneErrors.push(error.message);
          console.error(error);
        });
        phone.on("console", (message) => {
          if (message.type() === "error") phoneErrors.push(message.text());
        });
        await phone.route("**/*", (route) =>
          new URL(route.request().url()).origin === new URL(url).origin
            ? route.continue()
            : route.abort()
        );
        // Font Awesome glyphs are CSS generated content, so they join a tab
        // button's accessible name; find the tab by its label instead.
        const navButton = (label) =>
          phone.locator(
            `button:has(span.MuiBottomNavigationAction-label:text-is("${label}"))`
          );
        await phone.goto(url + "?mode=mobile");
        await phone.waitForFunction(() => window.__strategyWindowsReady);
        await phone.evaluate(() => sessionStorage.clear());

        // Phones get the guides in the tab, not in a floating window.
        assert.equal(
          await phone.locator("[data-testid=strategy-popout]").count(),
          0,
          "mobile: no pop-out button on a phone"
        );
        // The Info tab is one scrolling page: the mobile TopBar's setup
        // details come first, the guide list sits below them in normal flow.
        const infoTab = phone.getByTestId("game-info-tab");
        const tabBox = await infoTab.boundingBox();
        assert.ok(tabBox.height > 500, `mobile: the Info tab fills the screen above the nav (${tabBox.height}px)`);
        const setupHeading = infoTab.getByText("Open Roles 12P", { exact: true });
        await setupHeading.waitFor();
        await infoTab.getByText("Info tab guide 1").waitFor();
        const strategiesHeader = infoTab.getByText("Strategies", { exact: true });
        const [setupBox, strategiesBox, firstGuideBox] = [
          await setupHeading.boundingBox(),
          await strategiesHeader.boundingBox(),
          await infoTab.getByText("Info tab guide 1").boundingBox(),
        ];
        assert.ok(
          setupBox.y < strategiesBox.y && strategiesBox.y < firstGuideBox.y,
          `mobile: setup details (${Math.round(setupBox.y)}), Strategies (${Math.round(strategiesBox.y)}) and guides (${Math.round(firstGuideBox.y)}) run top to bottom`
        );
        checks += 4;
        if (process.env.SCREENSHOT_DIR) {
          await phone.screenshot({
            path: path.join(process.env.SCREENSHOT_DIR, `strategies-mobile-top-${engine}.png`),
          });
        }

        // No second scroller: the tab box itself is the only element that
        // scrolls inside the Info tab.
        const scrollers = await infoTab.evaluate((tab) => {
          const scrolls = (el) => {
            const style = getComputedStyle(el);
            return (
              (["auto", "scroll"].includes(style.overflowY) ||
                ["auto", "scroll"].includes(style.overflowX)) &&
              (el.scrollHeight > el.clientHeight + 1 ||
                el.scrollWidth > el.clientWidth + 1)
            );
          };
          return [tab, ...tab.querySelectorAll("*")]
            .filter(scrolls)
            .map((el) => el.dataset.testid || el.tagName);
        });
        assert.deepEqual(scrollers, ["game-info-tab"], "mobile: the Info tab is a single scroller");
        const tabMetrics = await infoTab.evaluate((el) => ({
          clientHeight: el.clientHeight,
          scrollHeight: el.scrollHeight,
        }));
        assert.ok(
          tabMetrics.scrollHeight > tabMetrics.clientHeight,
          `mobile: setup details and the guide list share one taller scroll (${tabMetrics.scrollHeight}px in ${tabMetrics.clientHeight}px)`
        );
        checks += 2;

        // Scrolling the tab takes the setup details off the top: they belong
        // to the same page as the guides, not to a fixed pane above them.
        await infoTab.evaluate((el) => { el.scrollTop = el.scrollHeight; });
        assert.ok(await infoTab.evaluate((el) => el.scrollTop > 0), "mobile: the Info tab scrolls");
        assert.ok(
          (await setupHeading.boundingBox()).y < 0,
          "mobile: scrolling the tab carries the setup details out of view"
        );
        await infoTab.evaluate((el) => { el.scrollTop = 0; });
        checks += 2;

        // A guide can be opened while the game runs (the tab is not pregame-only).
        await infoTab.getByText("Info tab guide 3").click();
        await infoTab.getByText("Body of guide 3.", { exact: false }).waitFor();
        assert.ok(
          await infoTab.getByText("Body of guide 3.", { exact: false }).isVisible(),
          "mobile: an expanded guide shows its body in the page"
        );
        // The end of the expanded guide is reachable by scrolling the page.
        const endOfGuide = infoTab.getByText("END OF GUIDE", { exact: true });
        await endOfGuide.scrollIntoViewIfNeeded();
        const endBox = await endOfGuide.boundingBox();
        assert.ok(
          endBox.y >= tabBox.y &&
            endBox.y + endBox.height <= tabBox.y + tabBox.height,
          "mobile: the end of the expanded long guide is reachable inside the tab"
        );
        assert.ok(
          await infoTab.evaluate((el) => el.scrollTop > 0),
          "mobile: reaching the end of the expanded guide scrolls the tab"
        );
        await infoTab.evaluate((el) => { el.scrollTop = 0; });
        checks += 3;

        await infoTab.getByRole("button", { name: "Read full screen" }).click({ timeout: 3000 });
        const reader = phone.getByRole("dialog", { name: "Info tab guide 3" });
        await reader.waitFor();
        const readerScroll = reader.locator("[data-testid=strategy-reader-scroll]");
        for (const viewport of [{ width: 320, height: 640 }, { width: 495, height: 847 }, { width: 740, height: 390 }, { width: 390, height: 800 }]) {
          await phone.setViewportSize(viewport);
          const bounds = await reader.boundingBox();
          near(bounds.width, viewport.width, 1, "mobile: reader uses full viewport width");
          near(bounds.height, viewport.height, 1, "mobile: reader uses full viewport height");
          assert.ok(await readerScroll.evaluate(el => el.scrollHeight > el.clientHeight), "mobile: long reader body overflows");
          checks += 3;
        }
        const scrollBox = await readerScroll.boundingBox();
        await phone.mouse.move(scrollBox.x + scrollBox.width / 2, scrollBox.y + scrollBox.height / 2);
        await phone.mouse.wheel(0, 600);
        await phone.waitForFunction(() => document.querySelector("[data-testid=strategy-reader-scroll]").scrollTop > 0);
        await reader.getByText("END OF GUIDE", { exact: true }).scrollIntoViewIfNeeded();
        const ending = await reader.getByText("END OF GUIDE", { exact: true }).boundingBox();
        assert.ok(ending.y >= 0 && ending.y + ending.height <= 800, "mobile: final paragraph is reachable");
        const close = reader.getByRole("button", { name: "Close full-screen guide" });
        assert.ok(await close.isVisible(), "mobile: close button stays visible after scrolling");
        checks += 3;
        if (process.env.SCREENSHOT_DIR) {
          await readerScroll.evaluate(el => { el.scrollTop = 0; });
          await phone.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, `strategies-reader-${engine}.png`) });
        }
        await close.click();
        await reader.waitFor({ state: "hidden" });
        assert.ok(await infoTab.getByText("Body of guide 3.", { exact: false }).isVisible(), "mobile: closing preserves the expanded guide");
        await infoTab.getByRole("button", { name: "Read full screen" }).click();
        await reader.waitFor();
        await phone.keyboard.press("Escape");
        await reader.waitFor({ state: "hidden" });
        await navButton("Chat").click();
        assert.equal(await infoTab.isVisible(), false, "mobile: Info content hides on other tabs");
        await navButton("Info").click();
        assert.ok(await infoTab.isVisible(), "mobile: Info content returns when selected");
        checks += 4;

        // The pregame Actions tab points at where the guides went, instead of
        // keeping a second copy of the list.
        await navButton("Actions").click();
        await phone.getByTestId("guides-moved-hint").waitFor();
        assert.ok(
          await phone.getByTestId("guides-moved-open").isVisible(),
          "mobile: the Actions tab offers a way to the guides"
        );
        if (process.env.SCREENSHOT_DIR) {
          // Let the tab-colour transition finish so the shot shows the tab that
          // is actually selected.
          await phone.waitForTimeout(350);
          await phone.screenshot({
            path: path.join(process.env.SCREENSHOT_DIR, `strategies-actions-hint-${engine}.png`),
          });
        }
        await phone.getByTestId("guides-moved-open").click();
        assert.ok(
          await infoTab.isVisible(),
          "mobile: the hint opens the guide list in the Info tab"
        );
        checks += 3;

        if (process.env.SCREENSHOT_DIR) {
          await infoTab.evaluate((el) => { el.scrollTop = 0; });
          await phone.waitForTimeout(350);
          await phone.screenshot({
            path: path.join(process.env.SCREENSHOT_DIR, `strategies-mobile-${engine}.png`),
          });
        }

        assert.deepEqual(phoneErrors, [], `${engine}: no mobile page errors`);
        checks += 1;
        console.log(`ok ${engine} mobile: guides in the Info tab, scrolls, expands`);
        await phone.close();
      } finally {
        await browser.close();
      }
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  console.log(`${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
