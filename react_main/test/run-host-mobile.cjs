// Browser regression for the hosting page on phones and desktop: the game
// selector and filters stay in the page flow, both dropdown rows align, tab
// labels stay readable without arrow overlays, and setup actions fit.
//
//   npx rsbuild build --config rsbuild.host-mobile-test.config.ts
//   PLAYWRIGHT_MODULE=/path/to/playwright node test/run-host-mobile.cjs
//
// SCREENSHOT_DIR saves phone top/bottom and desktop screenshots.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const setups = {
  Mafia: [
    {
      id: "setup-guns",
      name: "Guns n Hookers",
      gameType: "Mafia",
      roles: JSON.stringify([
        { Cop: 1, Gunsmith: 1, Villager: 3, Hooker: 1, Mafioso: 1 },
      ]),
      count: null,
      closed: false,
      total: 7,
      played: 50,
      createdOrder: 3,
      favorite: false,
      ranked: true,
      competitive: false,
      gameSettings: {},
      creator: { id: "test-user", name: "TestUser", avatar: false },
    },
    {
      id: "setup-popular-7",
      name: "Seven Popular",
      gameType: "Mafia",
      roles: JSON.stringify([
        { Cop: 1, Doctor: 1, Villager: 3, Godfather: 1, Mafioso: 1 },
      ]),
      count: null,
      closed: false,
      total: 7,
      played: 400,
      createdOrder: 1,
      favorite: false,
      ranked: true,
      competitive: false,
      gameSettings: {},
      creator: { id: "test-user", name: "TestUser", avatar: false },
    },
    {
      id: "setup-long-name",
      name: "A Setup Name Long Enough To Need Multiple Lines On A Narrow Phone",
      gameType: "Mafia",
      roles: JSON.stringify([
        {
          Cop: 1,
          Doctor: 1,
          Detective: 1,
          Gunsmith: 1,
          Villager: 5,
          Godfather: 1,
          Hooker: 1,
          Mafioso: 2,
        },
      ]),
      count: null,
      closed: false,
      total: 13,
      played: 150,
      createdOrder: 2,
      favorite: true,
      ranked: true,
      competitive: false,
      gameSettings: {},
      creator: { id: "test-user", name: "TestUser", avatar: false },
    },
  ],
  Jotto: [
    {
      id: "setup-jotto",
      name: "Jotto Classic",
      gameType: "Jotto",
      roles: JSON.stringify([{}]),
      count: null,
      closed: false,
      total: 4,
      played: 10,
      createdOrder: 1,
      favorite: false,
      ranked: false,
      competitive: false,
      gameSettings: {},
      creator: { id: "test-user", name: "TestUser", avatar: false },
    },
  ],
};

async function main() {
  assert.ok(process.env.PLAYWRIGHT_MODULE, "Set PLAYWRIGHT_MODULE");
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const directory = path.resolve(
    process.argv[2] || "/tmp/ultimafia-host-mobile-browser"
  );
  if (!fs.existsSync(path.join(directory, "index.html")))
    throw new Error("Build the host mobile fixture first.");
  const shots = process.env.SCREENSHOT_DIR;

  const mime = {
    ".html": "text/html",
    ".js": "application/javascript",
    ".css": "text/css",
    ".png": "image/png",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
    ".svg": "image/svg+xml",
  };
  const requests = [];
  const server = http.createServer((req, res) => {
    const requestUrl = new URL(req.url, "http://localhost");
    const pathname = decodeURIComponent(requestUrl.pathname);
    if (pathname === "/api/setup/search") {
      requests.push(requestUrl.pathname + requestUrl.search);
      const sp = requestUrl.searchParams;
      const gameType = sp.get("gameType") || "Mafia";
      let list = (setups[gameType] || []).slice();
      const option = (sp.get("option") || "").toLowerCase();
      const sortBy = (sp.get("sortBy") || "").toLowerCase();
      const playerCount = sp.get("playerCount") ? Number(sp.get("playerCount")) : null;
      const minSlots = sp.get("minSlots") ? Number(sp.get("minSlots")) : null;
      const maxSlots = sp.get("maxSlots") ? Number(sp.get("maxSlots")) : null;
      if (option === "ranked") list = list.filter((s) => s.ranked);
      if (playerCount !== null) list = list.filter((s) => s.total === playerCount);
      if (minSlots !== null) list = list.filter((s) => s.total >= minSlots);
      if (maxSlots !== null) list = list.filter((s) => s.total <= maxSlots);
      const hasExact = playerCount !== null || (minSlots !== null && maxSlots !== null && minSlots === maxSlots);
      if (sortBy === "newest") {
        list.sort((a, b) => b.createdOrder - a.createdOrder);
      } else if (sortBy === "played" || (!sortBy && (option === "popular" || hasExact))) {
        list.sort((a, b) => b.played - a.played || b.createdOrder - a.createdOrder);
      } else {
        list.sort((a, b) => b.createdOrder - a.createdOrder);
      }
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      return res.end(JSON.stringify({ setups: list, pages: 1 }));
    }
    if (pathname === "/api/user/searchName") {
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      return res.end("[]");
    }
    let filename = path.resolve(directory, "." + pathname);
    if (
      !filename.startsWith(directory + path.sep) ||
      !fs.existsSync(filename) ||
      fs.statSync(filename).isDirectory()
    ) {
      if (path.extname(pathname)) {
        res.writeHead(404);
        return res.end();
      }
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

  const passed = [];
  const failed = [];
  const check = (ok, name, detail) => {
    (ok ? passed : failed).push(
      `${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`
    );
  };

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROMIUM_PATH
        ? { executablePath: process.env.CHROMIUM_PATH }
        : {}),
    });
    for (const palette of ["dark", "light"]) {
      for (const width of [320, 390, 1440]) {
        const page = await browser.newPage({
          viewport: { width, height: width === 1440 ? 900 : 844 },
        });
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        page.on("console", (message) => {
          if (message.type() === "error") errors.push(message.text());
        });
        await page.route("**/*", (route) => {
          const requestUrl = new URL(route.request().url());
          return requestUrl.origin === new URL(origin).origin
            ? route.continue()
            : route.abort();
        });
        await page.goto(
          `${origin}/play/host?game=Mafia&palette=${palette}`
        );
        await page.waitForFunction(() => window.__hostMobileReady);
        await page.getByText("Guns n Hookers", { exact: true }).waitFor();
        const label = `${palette} ${width}px`;

        const layout = await page.evaluate(() => {
          const rect = (el) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right };
          };
          const formControlFor = (el) => el?.closest(".MuiFormControl-root");
          const sortControl = formControlFor(
            document.querySelector("#host-sort-by-label")
          );
          const creatorLabel = [...document.querySelectorAll("label")].find(
            (el) => el.textContent === "Filter by creator"
          );
          const creatorControl = formControlFor(creatorLabel);
          const gameLabel = document.querySelector("#host-game-label");
          const gameControl = gameLabel?.closest(".MuiFormControl-root");
          const minLabel = [...document.querySelectorAll("label")].find(
            (el) => el.textContent === "Min slots"
          );
          const maxLabel = [...document.querySelectorAll("label")].find(
            (el) => el.textContent === "Max slots"
          );
          const playersLabel = [...document.querySelectorAll("label")].find(
            (el) => el.textContent === "Players"
          );
          const tablist = document.querySelector(".MuiTabs-scroller");
          const tablistRect = rect(tablist);
          const tabTexts = [...document.querySelectorAll('[role="tab"]')].map(
            (tab) => {
              const range = document.createRange();
              range.selectNodeContents(tab);
              const textRect = rect(range);
              const visible =
                textRect.x >= tablistRect.x - 0.5 &&
                textRect.right <= tablistRect.right + 0.5;
              return { label: tab.textContent, visible, textRect };
            }
          );
          const row = document.querySelector(".setup-row");
          const rowRect = rect(row);
          const hostButton = [...row.querySelectorAll("button")].find(
            (button) => button.textContent === "Host"
          );
          const favorite = row.querySelector('[aria-label="favorite"]');
          const deleteButton = row.querySelector('[aria-label="delete"]');
          return {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth,
            fixedButtons: [...document.querySelectorAll("button")].filter(
              (el) => getComputedStyle(el).position === "fixed"
            ).length,
            gameControl: rect(gameControl),
            minControl: rect(formControlFor(minLabel)),
            maxControl: rect(formControlFor(maxLabel)),
            playersControl: rect(formControlFor(playersLabel)),
            sortControl: rect(sortControl),
            creatorControl: rect(creatorControl),
            minMaxSameRow: (() => {
              const a = rect(formControlFor(minLabel));
              const b = rect(formControlFor(maxLabel));
              return Boolean(a && b && Math.abs(a.y - b.y) < 1);
            })(),
            tablist: tablistRect,
            tabTexts,
            visibleScrollButtons: [
              ...document.querySelectorAll(".MuiTabs-scrollButtons"),
            ].filter((el) => getComputedStyle(el).visibility === "visible")
              .length,
            desktopGameList: !!document.querySelector(".host .MuiListItemButton-root"),
            row: rowRect,
            hostButton: rect(hostButton),
            favorite: rect(favorite),
            deleteButton: rect(deleteButton),
          };
        });

        check(
          layout.scrollWidth <= layout.innerWidth,
          `${label}: no horizontal page overflow`,
          `${layout.scrollWidth} <= ${layout.innerWidth}`
        );
        check(
          layout.fixedButtons === 0,
          `${label}: no fixed game selector overlaps content`,
          layout.fixedButtons
        );
        check(
          layout.minMaxSameRow &&
            Math.abs(layout.minControl.w - layout.maxControl.w) < 1,
          `${label}: slot filters sit side by side`,
          { min: layout.minControl, max: layout.maxControl }
        );
        check(
          layout.playersControl && layout.playersControl.h > 0,
          `${label}: exact player count filter is visible`,
          layout.playersControl
        );
        check(
          ["Yours", "Popular", "Favorites"].every(
            (name) =>
              layout.tabTexts.find((tab) => tab.label === name)?.visible
          ),
          `${label}: primary tab labels are not clipped`,
          layout.tabTexts.filter((tab) => !tab.visible).map((tab) => tab.label)
        );
        check(
          layout.visibleScrollButtons === 0,
          `${label}: phone tabs do not use overlapping arrow buttons`,
          layout.visibleScrollButtons
        );

        if (shots) {
          fs.mkdirSync(shots, { recursive: true });
          await page.screenshot({
            path: path.join(shots, `${palette}-${width}-top.png`),
          });
          if (width < 900) {
            await page.evaluate(() =>
              window.scrollTo(0, document.documentElement.scrollHeight)
            );
            await page.screenshot({
              path: path.join(shots, `${palette}-${width}-bottom.png`),
            });
            await page.evaluate(() => window.scrollTo(0, 0));
          }
        }

        if (width < 900) {
          check(
            layout.gameControl && layout.gameControl.h > 0,
            `${label}: mobile game selector is in the page flow`
          );
          check(
            !layout.desktopGameList,
            `${label}: desktop game sidebar is hidden`
          );
          check(
            Math.abs(layout.sortControl.x - layout.creatorControl.x) < 1 &&
              Math.abs(layout.sortControl.w - layout.creatorControl.w) < 1,
            `${label}: sort and creator filters share left and width`,
            { sort: layout.sortControl, creator: layout.creatorControl }
          );
          check(
            layout.sortControl.x >= layout.gameControl.x - 0.5 &&
              layout.sortControl.right <= layout.gameControl.right + 0.5,
            `${label}: filter controls stay inside the filter panel`,
            { game: layout.gameControl, sort: layout.sortControl }
          );
          check(
            layout.hostButton &&
              layout.deleteButton &&
              layout.hostButton.x < layout.favorite.x &&
              layout.hostButton.x <= layout.row.x + 12 &&
              layout.deleteButton.right >= layout.row.right - 12,
            `${label}: setup actions straddle the row`,
            {
              row: layout.row,
              host: layout.hostButton,
              favorite: layout.favorite,
              delete: layout.deleteButton,
            }
          );

          const tab = page.getByRole("tab", { name: "Featured" });
          await tab.click();
          await page.getByRole("tab", { name: "Featured" }).waitFor();
          await page.waitForTimeout(250);
          check(
            requests.some((url) => url.includes("option=Featured")),
            `${label}: changing setup list updates the request`,
            requests.slice(-2)
          );
          check(
            await tab.evaluate((el) => el.getAttribute("aria-selected")) ===
              "true",
            `${label}: Featured tab is selected`
          );

          await page
            .getByRole("tab", { name: "Competitive" })
            .evaluate((el) => el.click());
          await page.waitForTimeout(500);
          const competitiveVisible = await page.evaluate(() => {
            const tab = [...document.querySelectorAll('[role="tab"]')].find(
              (el) =>
                el.textContent === "Competitive" &&
                el.getAttribute("aria-selected") === "true"
            );
            const tablist = document.querySelector(".MuiTabs-scroller");
            if (!tab || !tablist) return false;
            const range = document.createRange();
            range.selectNodeContents(tab);
            const text = range.getBoundingClientRect();
            const bounds = tablist.getBoundingClientRect();
            return (
              text.left >= bounds.left - 0.5 &&
              text.right <= bounds.right + 0.5
            );
          });
          check(
            competitiveVisible,
            `${label}: selecting an off-screen tab scrolls its label into view`
          );

          const gameSelect = page.getByRole("combobox", { name: /Game/ });
          await gameSelect.click();
          await page
            .locator('[role="option"]')
            .filter({ hasText: "Jotto" })
            .click();
          await page.getByText("Jotto Classic", { exact: true }).waitFor();
          check(
            new URL(page.url()).searchParams.get("game") === "Jotto",
            `${label}: game select updates the game query`,
            page.url()
          );
          check(
            requests.some((url) => url.includes("gameType=Jotto")),
            `${label}: game select requests the chosen game`,
            requests.slice(-2)
          );
        } else {
          check(
            !layout.gameControl && layout.desktopGameList,
            `${label}: desktop uses the game sidebar instead of a select`,
            { game: layout.gameControl, list: layout.desktopGameList }
          );
          check(
            Math.abs(layout.minControl.x - layout.sortControl.x) < 1,
            `${label}: filters align to the same left edge`,
            { min: layout.minControl, sort: layout.sortControl }
          );
          check(
            layout.tabTexts.every((tab) => tab.visible),
            `${label}: desktop shows every tab label`,
            layout.tabTexts.filter((tab) => !tab.visible)
          );

          // Verify player-count search defaults to most played even on Ranked,
          // rejects invalid counts, preserves explicit sort overrides, and supports ranges.
          await page.getByRole("tab", { name: "Ranked" }).click();
          await page.waitForTimeout(250);
          const beforeCountReq = requests.length;
          const playersInput = page.getByTestId("host-player-count");
          await playersInput.fill("0");
          await page.waitForTimeout(250);
          const invalidVisible = await page.getByText("Enter 1–50").isVisible();
          check(
            invalidVisible && requests.length === beforeCountReq,
            `${label}: invalid exact player count is rejected without requesting`,
            { invalidVisible, beforeCountReq, afterLen: requests.length }
          );
          await playersInput.fill("7");
          await page.waitForTimeout(300);
          const exactReq = requests[requests.length - 1] || "";
          const exactOrder = await page.evaluate(() =>
            [...document.querySelectorAll(".setup-row")].map((row) =>
              row.textContent.includes("Seven Popular") ? "Seven Popular" : "Guns n Hookers"
            )
          );
          const defaultSortText = await page
            .getByRole("combobox", { name: /Sort by/ })
            .innerText();
          check(
            exactReq.includes("option=Ranked") &&
              exactReq.includes("playerCount=7") &&
              exactReq.includes("minSlots=7") &&
              exactReq.includes("maxSlots=7") &&
              exactReq.includes("sortBy=played") &&
              exactOrder.length === 2 &&
              exactOrder[0] === "Seven Popular" &&
              defaultSortText.includes("Most played"),
            `${label}: ranked exact player count defaults to most played`,
            { exactReq, exactOrder, defaultSortText }
          );
          await page.getByRole("combobox", { name: /Sort by/ }).click();
          await page.locator('[role="option"]').filter({ hasText: "Newest" }).click();
          await page.waitForTimeout(300);
          const newestReq = requests[requests.length - 1] || "";
          const newestOrder = await page.evaluate(() =>
            [...document.querySelectorAll(".setup-row")].map((row) =>
              row.textContent.includes("Seven Popular") ? "Seven Popular" : "Guns n Hookers"
            )
          );
          check(
            newestReq.includes("sortBy=newest") &&
              newestOrder.length === 2 &&
              newestOrder[0] === "Guns n Hookers",
            `${label}: explicit sort overrides default popularity ordering`,
            { newestReq, newestOrder }
          );
          // Reset sort to Default, clear exact count, and narrow Min slots.
          await page.getByRole("combobox", { name: /Sort by/ }).click();
          await page.locator('[role="option"]').filter({ hasText: /^Default/ }).click();
          await page.getByTestId("host-player-count-clear").click();
          await page.waitForTimeout(300);
          const minInput = page.getByLabel("Min slots");
          await minInput.fill("8");
          await page.waitForTimeout(300);
          const rangeReq = requests[requests.length - 1] || "";
          check(
            rangeReq.includes("minSlots=8") &&
              !rangeReq.includes("maxSlots=") &&
              !rangeReq.includes("playerCount=") &&
              rangeReq.includes("sortBy=played"),
            `${label}: narrowing Min slots defaults to played desc and omits default Max slots`,
            rangeReq
          );
        }

        await page.waitForTimeout(100);
        check(errors.length === 0, `${label}: no browser errors`, errors);
        await page.close();
      }
    }
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }

  for (const p of passed) console.log("ok   " + p);
  for (const f of failed) console.log("FAIL " + f);
  console.log(`${passed.length} passed, ${failed.length} failed`);
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
