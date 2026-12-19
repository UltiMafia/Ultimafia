// Run against a real local stack, not a component harness. Use a dedicated
// spectator's Playwright storage state (outside the repo), and games visible
// in the first lobby page. Example: STATE=/private/state.json GAME=abc
// PLAYER=Alice MESSAGE='last line' node perf/lobby-entry.e2e.cjs 3410 3411
// For a saved game set MODE=review and use a line visible in Pregame.
// For a live Night 1 set MODE=history and use the first Day 1 line.
// CHECK_RETAINED=1 also verifies Back → Spectate reuses the live session.
const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { STATE, GAME, PLAYER, MESSAGE, MODE = "live" } = process.env;
const ports = process.argv.slice(2);
assert(process.platform !== "win32", "Use Linux/macOS Chromium");
assert(STATE && GAME && PLAYER && MESSAGE && ports.length, "Missing fixture parameters");
assert(["live", "review", "history"].includes(MODE));
assert(/^[\w-]+$/.test(GAME));

async function run(browser, port) {
  assert(/^\d+$/.test(port));
  const context = await browser.newContext({
    storageState: STATE,
    viewport: { width: 1440, height: 900 },
  });
  try {
    const page = await context.newPage();
    const errors = [];
    let profiles = 0;
    let connectCount = 0;
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (req) => {
      const path = new URL(req.url()).pathname;
      if (path.endsWith("/profile")) profiles++;
      if (path === `/api/game/${GAME}/connect`) connectCount++;
    });
    await page.addInitScript(() => {
      localStorage.setItem("cookieConsent", "rejected");
      window.addEventListener("click", () => { window.clickTime = performance.now(); }, true);
    });
    await page.goto(`http://localhost:${port}/`, { waitUntil: "commit" });
    const selector = `a[href^="/game/${GAME}"]`;
    const home = await page.waitForFunction((selector) => {
      if (!document.querySelector(selector)?.offsetHeight) return false;
      return new Promise((resolve) => requestAnimationFrame(() => resolve(Math.round(performance.now()))));
    }, selector);
    // Fixed reading interval outside both timed windows. Keep it the same
    // for each arm; the application may use this time to warm route code.
    await page.waitForTimeout(800);
    const link = page.locator(`${selector}:visible`).first();
    assert.equal((await link.innerText()).toLowerCase(), MODE === "review" ? "review" : "spectate");
    await link.click();
    if (MODE === "history") {
      await page.getByRole("tab", { name: "Night 1", exact: true, selected: true }).waitFor();
      await page.getByRole("tab", { name: "Day 1", exact: true }).click();
    }
    const entry = await page.waitForFunction(({ player, message }) => {
      const root = document.querySelector(".game-session");
      const chat = root?.querySelector(".speech-wrapper .speech-display");
      if (!chat?.offsetHeight || !root.innerText.includes(player) || !chat.innerText.includes(message)) return false;
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() =>
        resolve(Math.round(performance.now() - window.clickTime))
      )));
    }, { player: PLAYER, message: MESSAGE });
    const result = { port, mode: MODE, home: await home.jsonValue(), [MODE === "history" ? "previousDay" : "entry"]: await entry.jsonValue() };
    // Tab and Back clicks can move the pointer over an avatar. Count only
    // profiles requested before the first transcript was ready.
    result.profiles = profiles;
    if (process.env.CHECK_LAZY) assert.equal(profiles, 0, "Unopened profiles fetched");
    if (MODE === "live") {
      const connections = await page.evaluate((game) => performance.getEntriesByType("resource")
        .filter((e) => new URL(e.name).pathname === `/api/game/${game}/connect`)
        .map((e) => ({
          start: Math.round(e.startTime - window.clickTime),
          duration: Math.round(e.responseEnd - e.startTime),
          queue: Math.round(e.requestStart - e.startTime),
          server: Object.fromEntries(e.serverTiming.map((t) => [t.name, t.duration])),
        })), GAME);
      assert.equal(connectCount, 1, "Expected one game connection request");
      assert.equal(connections.length, 1, "Missing connection timing");
      result.connect = connections[0];
      for (const name of ["Pregame", "Day 1"]) {
        await page.getByRole("tab", { name, exact: true }).click();
        const elapsed = await page.waitForFunction(({ name, message }) => {
          const selected = [...document.querySelectorAll('.game [role=tab][aria-selected=true]')];
          if (!selected.some((tab) => tab.ariaLabel === name)) return false;
          if (name === "Pregame" && !selected.some((tab) => tab.innerText === name)) return false;
          if (name === "Day 1" && !document.querySelector(".game .speech-wrapper .speech-display")?.innerText.includes(message)) return false;
          return new Promise((resolve) => requestAnimationFrame(() => resolve(Math.round(performance.now() - window.clickTime))));
        }, { name, message: MESSAGE });
        result[name] = await elapsed.jsonValue();
      }
      if (process.env.CHECK_RETAINED) {
        await page.mouse.move(0, 0);
        await page.goBack();
        await link.click();
        await page.mouse.move(0, 0);
        const chat = page.locator(".game-session .speech-wrapper .speech-display:visible");
        await chat.filter({ hasText: MESSAGE }).first().waitFor();
        assert.equal(connectCount, 1, "Reopening the retained game issued another token");
      }
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify(result));
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch();
  try {
    for (const port of ports) await run(browser, port);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
