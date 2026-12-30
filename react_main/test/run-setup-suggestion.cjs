// Browser regression and screenshot runner for setup changes and suggestions.
//
//   npx rsbuild build --config rsbuild.setup-suggestion-test.config.ts
//   PLAYWRIGHT_MODULE=/path/to/playwright node test/run-setup-suggestion.cjs
//
// Covers the host's Change Setup button (ranked and unranked), the player's
// Suggest Setup dialog (ranked-only setup list, socket payload), the host's
// one-click Use Setup button on the suggestion chat message, and the phone
// full-screen dialog/touch targets. SCREENSHOT_DIR receives PNGs.
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const VIEWPORTS = [
  { name: "desktop", options: { viewport: { width: 1440, height: 900 } } },
  {
    name: "phone",
    options: {
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    },
  },
];

async function main() {
  if (!process.env.PLAYWRIGHT_MODULE)
    throw new Error("Set PLAYWRIGHT_MODULE to an isolated Playwright installation.");
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const directory = path.resolve(
    process.argv[2] || "/tmp/ultimafia-setup-suggestion-browser"
  );
  if (!fs.existsSync(path.join(directory, "index.html")))
    throw new Error("Build the setup suggestion fixture first.");
  const shots = process.env.SCREENSHOT_DIR;
  const mime = {
    ".html": "text/html",
    ".js": "application/javascript",
    ".css": "text/css",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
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
      if (path.extname(pathname)) {
        res.writeHead(404);
        res.end();
        return;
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
  const url = `http://127.0.0.1:${server.address().port}/`;
  const failures = [];
  const passes = [];
  const check = (ok, name, detail) =>
    (ok ? passes : failures).push(`${name}${detail ? " " + JSON.stringify(detail) : ""}`);
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    });
    for (const { name, options } of VIEWPORTS) {
      const vp = options.viewport;
      const context = await browser.newContext(options);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.route("**/*", (route) => {
        const u = new URL(route.request().url());
        if (u.protocol === "data:" || u.hostname === "127.0.0.1") return route.continue();
        errors.push("blocked external request " + u.origin);
        return route.abort();
      });
      // Fixture taps the real bottom nav tabs on a phone.
      const open = async (query) => {
        await page.goto(url + "?" + query);
        await page.waitForFunction(() => window.__setupSuggestionReady);
        await page.waitForTimeout(250);
      };
      const shot = async (filename) => {
        // Keep hover tooltips/popovers away from whatever is under the pointer
        // after a layout change, even when screenshots are not being saved.
        await page.mouse.move(2, vp.height - 2);
        await page.waitForTimeout(350);
        if (shots) await page.screenshot({ path: path.join(shots, filename) });
      };
      const buttonBox = async (label) =>
        page.evaluate((label) => {
          const buttons = [...document.querySelectorAll("button")].filter(
            (button) =>
              (button.textContent.trim() === label ||
                button.getAttribute("aria-label") === label) &&
              button.getClientRects().length > 0 &&
              getComputedStyle(button).visibility !== "hidden"
          );
          if (!buttons.length) return { found: false };
          const button = buttons[0];
          const rect = button.getBoundingClientRect();
          const inside =
            rect.width > 0 &&
            rect.height > 0 &&
            rect.top >= 0 &&
            rect.left >= 0 &&
            rect.bottom <= innerHeight &&
            rect.right <= innerWidth;
          const hit = inside
            ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
            : null;
          return {
            found: true,
            inside,
            topmost: Boolean(hit) && button.contains(hit),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            top: Math.round(rect.top),
            bottom: Math.round(rect.bottom),
          };
        }, label);
      const linkStyle = async (label) =>
        page.evaluate((label) => {
          const buttons = [...document.querySelectorAll("button")].filter(
            (button) =>
              (button.textContent.trim() === label ||
                button.getAttribute("aria-label") === label) &&
              button.getClientRects().length > 0 &&
              getComputedStyle(button).visibility !== "hidden"
          );
          if (!buttons.length) return { found: false };
          const button = buttons[0];
          const style = getComputedStyle(button);
          const rect = button.getBoundingClientRect();
          return {
            found: true,
            color: style.color,
            textDecorationLine: style.textDecorationLine,
            fontWeight: style.fontWeight,
            cursor: style.cursor,
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          };
        }, label);
      const visibleButtonCount = async (label) =>
        page.evaluate((label) => {
          return [...document.querySelectorAll("button")].filter(
            (button) =>
              (button.textContent.trim() === label ||
                button.getAttribute("aria-label") === label) &&
              button.getClientRects().length > 0 &&
              getComputedStyle(button).visibility !== "hidden"
          ).length;
        }, label);

      // The top-bar entry button opens the setup browser in suggest mode.
      await open("role=player&panel=info");
      let box = await buttonBox("Suggest Setup");
      check(
        box.found && box.inside && box.topmost && box.height >= 28,
        `${name}: Suggest Setup is on screen and tappable`,
        box
      );
      if (name === "desktop") {
        const layout = await page.evaluate(() => {
          const headers = [
            ...document.querySelectorAll(
              ".left-panel .side-menu > .title-box, .meeting-tabs, .right-panel .side-menu > .title-box"
            ),
          ].map((el) => Math.round(el.getBoundingClientRect().top));
          const button = [...document.querySelectorAll("button")].find(
            (b) =>
              b.textContent.trim() === "Suggest Setup" ||
              b.getAttribute("aria-label") === "Suggest Setup"
          );
          const rect = button?.getBoundingClientRect();
          return {
            headers,
            spread: headers.length ? Math.max(...headers) - Math.min(...headers) : null,
            buttonBottom: rect ? Math.round(rect.bottom) : null,
            headerTop: headers.length ? Math.min(...headers) : null,
          };
        });
        check(
          layout.headers.length === 3 &&
            layout.spread <= 1 &&
            layout.buttonBottom <= layout.headerTop,
          "desktop: three panel headers align and Suggest Setup sits in the top bar",
          layout
        );
        await shot("desktop-player-lobby.png");
      } else {
        await shot("phone-player-info.png");
      }
      await page.getByRole("button", { name: "Suggest Setup" }).first().click();
      await page.waitForSelector('[data-testid="setup-suggest-hint"]');
      await page.waitForTimeout(350);
      check(
        (await page.locator('[data-testid="setup-suggest-hint"]').count()) === 1,
        `${name}: suggest dialog explains the lobby handoff`
      );
      const searches = await page.evaluate(() => window.__searchQueries);
      check(
        searches.length > 0 && searches.every((q) => /[?&]option=ranked/.test(q)),
        `${name}: ranked lobby only browses ranked setups`,
        searches
      );
      check(
        searches.every((q) => /[?&]minSlots=3/.test(q)),
        `${name}: setup search keeps the lobby player count`,
        searches
      );
      const dialogGeometry = await page.evaluate(() => {
        const paper = document.querySelector(".MuiDialog-paper");
        if (!paper) return null;
        const rect = paper.getBoundingClientRect();
        const confirm = document.querySelector('[data-testid="setup-browser-confirm"]');
        const cancel = [...document.querySelectorAll(".MuiDialog-root button")].find(
          (b) => b.textContent.trim() === "Cancel"
        );
        const confirmRect = confirm?.getBoundingClientRect();
        const cancelRect = cancel?.getBoundingClientRect();
        return {
          top: Math.round(rect.top),
          left: Math.round(rect.left),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          confirmInside:
            !!confirmRect &&
            confirmRect.top >= 0 &&
            confirmRect.bottom <= innerHeight &&
            confirmRect.left >= 0 &&
            confirmRect.right <= innerWidth,
          confirmHeight: confirmRect ? Math.round(confirmRect.height) : 0,
          cancelInside:
            !!cancelRect &&
            cancelRect.top >= 0 &&
            cancelRect.bottom <= innerHeight &&
            cancelRect.left >= 0 &&
            cancelRect.right <= innerWidth,
        };
      });
      if (name === "phone") {
        check(
          dialogGeometry &&
            dialogGeometry.width >= vp.width - 1 &&
            dialogGeometry.height >= vp.height - 1,
          "phone: setup browser fills the screen",
          dialogGeometry
        );
      }
      check(
        dialogGeometry && dialogGeometry.confirmInside && dialogGeometry.cancelInside,
        `${name}: dialog actions stay on screen`,
        dialogGeometry
      );
      check(
        dialogGeometry && dialogGeometry.confirmHeight >= 28,
        `${name}: confirm button is a touch-sized target`,
        dialogGeometry
      );
      await shot(`${name}-player-dialog.png`);
      await page.getByRole("button", { name: /Ranked Snowball/ }).first().click();
      const selection = await page.evaluate(() => {
        const selected = document.querySelector('[data-testid="setup-browser-selected"]');
        if (!selected) return { found: false };
        const row = selected.closest('[data-testid="setup-browser-row"]');
        const card = row.querySelector(".setup");
        const labelRect = selected.getBoundingClientRect();
        const cardRect = card.getBoundingClientRect();
        const rowRect = row.getBoundingClientRect();
        const overlap = !(
          labelRect.right <= cardRect.left ||
          labelRect.left >= cardRect.right ||
          labelRect.bottom <= cardRect.top ||
          labelRect.top >= cardRect.bottom
        );
        return {
          found: true,
          overlap,
          insideRow:
            labelRect.left >= rowRect.left - 1 &&
            labelRect.right <= rowRect.right + 1 &&
            labelRect.top >= rowRect.top - 1 &&
            labelRect.bottom <= rowRect.bottom + 1,
        };
      });
      check(
        selection.found && !selection.overlap && selection.insideRow,
        `${name}: Selected label sits in the row header without overlapping the setup card`,
        selection
      );
      await shot(`${name}-player-dialog-selected.png`);
      await page.getByTestId("setup-browser-confirm").click();
      await page.waitForTimeout(200);
      let sent = await page.evaluate(() => window.__sent);
      check(
        sent.length === 1 &&
          sent[0][0] === "suggestSetup" &&
          sent[0][1] === "setup-ranked-1",
        `${name}: confirming sends the suggestion`,
        sent
      );
      check(
        (await page.locator(".MuiDialog-paper").count()) === 0,
        `${name}: dialog closes after suggesting`
      );

      // Player-count search on a ranked 3-player lobby validates lobby minimum,
      // defaults to server popularity sort, supports explicit sort override, and clears cleanly.
      await open("role=player&panel=info");
      await page.getByRole("button", { name: "Suggest Setup" }).first().click();
      await page.waitForSelector('[data-testid="setup-browser-player-count"]');
      await page.waitForTimeout(300);
      const countInput = page.getByTestId("setup-browser-player-count");
      const beforeInvalid = await page.evaluate(() => window.__searchQueries.length);
      await countInput.fill("2");
      await page.waitForTimeout(350);
      const invalidHelper = await page.evaluate(() =>
        document.body.innerText.includes("At least 3 players")
      );
      const afterInvalid = await page.evaluate(() => window.__searchQueries);
      check(
        invalidHelper && afterInvalid.length === beforeInvalid,
        `${name}: player count below seated players is rejected without searching`,
        { invalidHelper, beforeInvalid, afterLength: afterInvalid.length }
      );
      await countInput.fill("10");
      await page.waitForTimeout(400);
      const afterExact = await page.evaluate(() => window.__searchQueries);
      const exactQuery = afterExact[afterExact.length - 1] || "";
      const defaultSortText = await page
        .getByRole("combobox", { name: /Sort by/ })
        .innerText();
      check(
        afterExact.length > beforeInvalid &&
          /[?&]option=ranked/.test(exactQuery) &&
          /[?&]playerCount=10/.test(exactQuery) &&
          /[?&]minSlots=10/.test(exactQuery) &&
          /[?&]maxSlots=10/.test(exactQuery) &&
          !/[?&]sortBy=/.test(exactQuery) &&
          defaultSortText.includes("Most played"),
        `${name}: exact player count search uses ranked filter and default popularity sort`,
        { exactQuery, defaultSortText }
      );
      await page.getByRole("combobox", { name: /Sort by/ }).click();
      await page.locator('[role="option"]').filter({ hasText: "Newest" }).click();
      await page.waitForTimeout(350);
      const afterSort = await page.evaluate(() => window.__searchQueries);
      const sortQuery = afterSort[afterSort.length - 1] || "";
      check(
        /[?&]playerCount=10/.test(sortQuery) && /[?&]sortBy=newest/.test(sortQuery),
        `${name}: explicit sort selection overrides default popularity sort`,
        sortQuery
      );
      await page.getByTestId("setup-browser-player-count-clear").click();
      await page.waitForTimeout(350);
      const afterClear = await page.evaluate(() => window.__searchQueries);
      const clearQuery = afterClear[afterClear.length - 1] || "";
      check(
        /[?&]minSlots=3/.test(clearQuery) &&
          !/[?&]playerCount=/.test(clearQuery) &&
          !/[?&]maxSlots=/.test(clearQuery),
        `${name}: clearing player count restores lobby minimum search`,
        clearQuery
      );

      // Bounce lobbies enforce the team count minimum on player-count searches.
      await open("role=host&ranked=0&panel=info&gameType=Bounce&bounceTeams=4");
      await page.getByRole("button", { name: "Change Setup" }).first().click();
      await page.waitForSelector('[data-testid="setup-browser-player-count"]');
      await page.waitForTimeout(300);
      const bounceCountInput = page.getByTestId("setup-browser-player-count");
      const bounceBefore = await page.evaluate(() => window.__searchQueries.length);
      await bounceCountInput.fill("3");
      await page.waitForTimeout(350);
      const bounceAfter = await page.evaluate(() => window.__searchQueries.length);
      const bounceHelper = await page.evaluate(() =>
        document.body.innerText.includes("At least 4 players")
      );
      check(
        bounceHelper && bounceAfter === bounceBefore,
        `${name}: Bounce lobby enforces team count minimum`,
        { bounceHelper, bounceBefore, bounceAfter }
      );

      // Unranked lobbies browse popular setups instead.
      await open("role=player&ranked=0&panel=info");
      await page.getByRole("button", { name: "Suggest Setup" }).first().click();
      await page.waitForSelector('[data-testid="setup-suggest-hint"]');
      await page.waitForTimeout(350);
      const unrankedSearches = await page.evaluate(() => window.__searchQueries);
      check(
        unrankedSearches.length > 0 &&
          unrankedSearches.every((q) => /[?&]option=popular/.test(q)),
        `${name}: unranked lobby browses popular setups`,
        unrankedSearches
      );

      // Non-Mafia lobbies get the same Change Setup / Suggest Setup flow.
      const nonMafiaQuery = "gameType=" + encodeURIComponent("Secret Dictator");
      await open(`role=player&ranked=0&panel=info&${nonMafiaQuery}`);
      box = await buttonBox("Suggest Setup");
      check(
        box.found && box.inside && box.topmost,
        `${name}: Suggest Setup is available in non-Mafia games`,
        box
      );
      await page.getByRole("button", { name: "Suggest Setup" }).first().click();
      await page.waitForSelector('[data-testid="setup-suggest-hint"]');
      await page.waitForTimeout(350);
      const nonMafiaSearches = await page.evaluate(() => window.__searchQueries);
      check(
        nonMafiaSearches.length > 0 &&
          nonMafiaSearches.every(
            (q) =>
              /gameType=Secret(?:\+|%20)Dictator/.test(q) &&
              /option=popular/.test(q)
          ),
        `${name}: non-Mafia setup browser searches that game type`,
        nonMafiaSearches
      );
      await page.getByRole("button", { name: /Ranked Snowball/ }).first().click();
      await page.getByTestId("setup-browser-confirm").click();
      await page.waitForTimeout(200);
      sent = await page.evaluate(() => window.__sent);
      check(
        sent.length === 1 &&
          sent[0][0] === "suggestSetup" &&
          sent[0][1] === "setup-ranked-1",
        `${name}: non-Mafia confirm sends the suggestion`,
        sent
      );

      await open(`role=host&ranked=0&panel=info&${nonMafiaQuery}`);
      check(
        (await visibleButtonCount("Suggest Setup")) === 0,
        `${name}: non-Mafia host has no Suggest Setup`
      );
      const nonMafiaHostBox = await buttonBox("Change Setup");
      check(
        nonMafiaHostBox.found && nonMafiaHostBox.inside && nonMafiaHostBox.topmost,
        `${name}: non-Mafia host sees Change Setup`,
        nonMafiaHostBox
      );
      if (name === "desktop") await shot("desktop-non-mafia-host.png");
      await page.getByRole("button", { name: "Change Setup" }).first().click();
      await page.waitForSelector(".MuiDialog-paper");
      await page.waitForTimeout(350);
      await shot(`${name}-non-mafia-host-dialog.png`);
      const nonMafiaHostSearches = await page.evaluate(() => window.__searchQueries);
      check(
        nonMafiaHostSearches.length > 0 &&
          nonMafiaHostSearches.every(
            (q) => /gameType=Secret(?:\+|%20)Dictator/.test(q)
          ),
        `${name}: non-Mafia host dialog searches that game type`,
        nonMafiaHostSearches
      );
      await page.getByRole("button", { name: /Ranked Mafia Madness/ }).first().click();
      await page.getByTestId("setup-browser-confirm").click();
      await page.waitForTimeout(200);
      sent = await page.evaluate(() => window.__sent);
      check(
        sent.length === 1 &&
          sent[0][0] === "changeSetup" &&
          sent[0][1] === "setup-ranked-2",
        `${name}: non-Mafia host confirm sends changeSetup`,
        sent
      );

      await open(`role=host&started=1&panel=info&${nonMafiaQuery}`);
      check(
        (await visibleButtonCount("Change Setup")) === 0,
        `${name}: started non-Mafia game hides Change Setup`
      );

      // Fixed-player-total games only browse setups with that exact size.
      await open("role=host&ranked=0&panel=info&gameType=Chess");
      await page.getByRole("button", { name: "Change Setup" }).first().click();
      await page.waitForSelector(".MuiDialog-paper");
      await page.waitForTimeout(350);
      const chessSearches = await page.evaluate(() => window.__searchQueries);
      const chessCountState = await page.evaluate(() => {
        const input = document.querySelector('[data-testid="setup-browser-player-count"]');
        return input ? { disabled: input.disabled, value: input.value } : null;
      });
      check(
        chessSearches.length > 0 &&
          chessSearches.every(
            (q) =>
              /gameType=Chess/.test(q) &&
              /minSlots=2/.test(q) &&
              /maxSlots=2/.test(q)
          ) &&
          chessCountState &&
          chessCountState.disabled &&
          chessCountState.value === "2",
        `${name}: fixed-size setup browser requests exact player count`,
        { chessSearches, chessCountState }
      );

      // The host gets Change Setup in the top bar and the link on the message.
      await open("role=host&panel=info");
      check((await visibleButtonCount("Suggest Setup")) === 0, `${name}: host has no Suggest Setup`);
      const hostBox = await buttonBox("Change Setup");
      check(
        hostBox.found && hostBox.inside && hostBox.topmost,
        `${name}: Change Setup is on screen for the host`,
        hostBox
      );
      if (name === "phone") await shot("phone-host-info.png");
      await open("role=host");
      await page.waitForTimeout(200);
      let applyBox = await buttonBox("Use Setup");
      check(
        applyBox.found && applyBox.inside && applyBox.topmost,
        `${name}: host's Use Setup link sits on the suggestion message`,
        applyBox
      );
      const applyStyle = await linkStyle("Use Setup");
      check(
        applyStyle.found &&
          applyStyle.color === "rgb(239, 191, 4)" &&
          applyStyle.textDecorationLine.includes("underline") &&
          Number(applyStyle.fontWeight) >= 700 &&
          applyStyle.cursor === "pointer" &&
          applyStyle.height < 26,
        `${name}: Use Setup is a yellow underlined bold link, not a fat button`,
        applyStyle
      );
      await shot(`${name}-host-suggestion.png`);
      if (name === "desktop") {
        const alertText = await page.evaluate(() => {
          const row = [...document.querySelectorAll(".message")].find((m) =>
            m.textContent.includes("Bob suggested the setup")
          );
          return row ? row.textContent.trim() : null;
        });
        check(
          alertText &&
            alertText.includes("Bob suggested the setup: Ranked Snowball (10 players)") &&
            alertText.includes("Use Setup") &&
            !alertText.includes("Current setup"),
          `${name}: suggestion message names the setup and offers Use Setup`,
          alertText
        );
      }
      await page.getByRole("button", { name: "Use Setup" }).first().click();
      sent = await page.evaluate(() => window.__sent);
      check(
        sent.length === 1 &&
          sent[0][0] === "changeSetup" &&
          sent[0][1] === "setup-ranked-1",
        `${name}: Use Setup immediately switches to the suggested setup`,
        sent
      );

      // Host's own dialog still works and is labelled Change Setup.
      if (name === "phone") await page.getByRole("button", { name: "Info" }).click();
      await page.getByRole("button", { name: "Change Setup" }).first().click();
      await page.waitForSelector(".MuiDialog-paper");
      await page.waitForTimeout(350);
      check(
        (await page.locator('[data-testid="setup-suggest-hint"]').count()) === 0,
        `${name}: host dialog is not the suggestion dialog`
      );
      await shot(`${name}-host-dialog.png`);
      await page.getByRole("button", { name: /Ranked Mafia Madness/ }).first().click();
      await page.getByTestId("setup-browser-confirm").click();
      await page.waitForTimeout(200);
      sent = await page.evaluate(() => window.__sent);
      check(
        sent.length === 2 &&
          sent[1][0] === "changeSetup" &&
          sent[1][1] === "setup-ranked-2",
        `${name}: host's confirmed change sends changeSetup`,
        sent
      );

      // A non-host sees the suggestion but no Use Setup button.
      await open("role=player");
      check((await visibleButtonCount("Use Setup")) === 0, `${name}: players get no Use Setup button`);
      check(
        await page.evaluate(() =>
          document.body.innerText.includes("Bob suggested the setup: Ranked Snowball (10 players)")
        ),
        `${name}: players still see the suggestion message`
      );

      // Once applied, the suggestion has no action and no leftover text.
      await open("role=host&apply=1");
      check(
        (await visibleButtonCount("Use Setup")) === 0,
        `${name}: applied suggestion hides the suggestion link`
      );
      const applied = await page.evaluate(() => ({
        hasCurrentSetup: document.body.innerText.includes("Current setup"),
        hasSuggestionText: document.body.innerText.includes(
          "Bob suggested the setup: Ranked Snowball (10 players)"
        ),
      }));
      check(
        !applied.hasCurrentSetup && applied.hasSuggestionText,
        `${name}: applied suggestion shows no Current setup text`,
        applied
      );

      if (name === "desktop") {
        const leaveRadius = async () =>
          page.evaluate(() => {
            const btn = [...document.querySelectorAll("button")].find(
              (b) => b.textContent.trim() === "Leave"
            );
            if (!btn) return { found: false };
            const s = getComputedStyle(btn);
            return {
              found: true,
              isLastButton: btn.classList.contains("MuiButtonGroup-lastButton"),
              tl: s.borderTopLeftRadius,
              tr: s.borderTopRightRadius,
              br: s.borderBottomRightRadius,
              bl: s.borderBottomLeftRadius,
            };
          });

        // With buttons beside Leave, Leave joins them on the left.
        await open("role=host");
        let lr = await leaveRadius();
        check(
          lr.found &&
            lr.isLastButton &&
            lr.tl === "0px" &&
            lr.bl === "0px" &&
            lr.tr !== "0px" &&
            lr.br !== "0px",
          "desktop: Leave button flattens left corners beside Change Setup",
          lr
        );

        await open("role=host&dev=1");
        lr = await leaveRadius();
        check(
          lr.found &&
            lr.isLastButton &&
            lr.tl === "0px" &&
            lr.bl === "0px" &&
            lr.tr !== "0px" &&
            lr.br !== "0px",
          "desktop: Leave button flattens left corners beside Fill and Change Setup",
          lr
        );

        // When preceding buttons disappear, Leave keeps rounded corners on all sides.
        for (const [label, query] of [
          ["started game", "role=host&started=1"],
          [
            "started non-Mafia game",
            "role=host&started=1&gameType=Secret%20Dictator",
          ],
          ["competitive pregame", "role=host&competitive=1"],
          ["spectator pregame", "role=player&spectator=1"],
        ]) {
          await open(query);
          lr = await leaveRadius();
          check(
            lr.found &&
              !lr.isLastButton &&
              lr.tl !== "0px" &&
              lr.tl === lr.tr &&
              lr.bl === lr.br,
            `desktop: Leave button keeps rounded left corners in ${label}`,
            lr
          );
        }
      }

      check(errors.length === 0, `${name}: no page errors`, errors);
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
  for (const p of passes) console.log("ok   " + p);
  for (const f of failures) console.log("FAIL " + f);
  console.log(`\n${passes.length} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
