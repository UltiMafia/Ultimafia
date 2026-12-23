// Run with a private Playwright STATE and a populated Main and Sandbox.
// Use isolated production builds on localhost, sharing the same backend.
const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { STATE, CHECK, WAN, DETAIL, GPU } = process.env;
const ports = process.argv.slice(2);
assert(process.platform !== "win32" && STATE && ports.length);

async function measure(browser, port) {
  assert(/^\d+$/.test(port));
  const context = await browser.newContext({
    storageState: STATE,
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    if (WAN) {
      const cdp = await context.newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false, latency: 80, downloadThroughput: 1250000, uploadThroughput: 625000,
      });
    }
    await page.addInitScript(() => {
      localStorage.setItem("cookieConsent", "rejected");
      localStorage.setItem("lobby", "Main");
      window.framesSeen = [];
      window.paints = [];
      let previous = "";
      function tick() {
        window.framesSeen.push(performance.now());
        const rows = [...document.querySelectorAll(".play .shiny-container")];
        const ids = rows.map(row => row.querySelector('a[href^="/game/"]')?.pathname.split("/")[2]);
        const lobby = new URLSearchParams(window.location.search).get("lobby");
        const key = [lobby, ...ids].join(":");
        if (rows.length && key !== previous &&
            document.querySelector('[role="tab"][aria-selected="true"]')?.textContent.includes(lobby) &&
            rows.every(row => row.querySelector(".setup-name"))) {
          const rect = rows[0].getBoundingClientRect();
          if (rect.height && rect.bottom > 0 && rect.top < window.innerHeight) {
            previous = key;
            const start = window.clicked;
            requestAnimationFrame(() => window.paints.push({ key, start, end: performance.now() }));
          }
        }
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
      window.clicked = 0;
      window.addEventListener("click", () => { window.clicked = performance.now(); }, true);
    });
    const results = [];
    for (const lobby of ["Main", "Sandbox", "Main"]) {
      const response = page.waitForResponse((r) => {
        const u = new URL(r.url());
        return u.pathname === "/api/game/list" && u.searchParams.get("lobby") === lobby;
      }, { timeout: 15000 });
      if (!results.length) await page.goto(`http://localhost:${port}/`, { waitUntil: "commit" });
      else await page.getByRole("tab", { name: new RegExp(lobby) }).click();
      const games = await (await response).json();
      const ids = [...new Set(games.filter(g => g.setup).map(g => g.id))];
      assert(ids.length && ids.every(id => /^[\w-]+$/.test(id)));
      const done = await page.waitForFunction((key) => {
        return window.paints.find(p => p.start === window.clicked && p.key === key)?.end;
      }, [lobby, ...ids].join(":"), { timeout: 8000 });
      const end = await done.jsonValue();
      await page.waitForTimeout(850);
      results.push(await page.evaluate(({ end, lobby }) => {
        const start = window.clicked;
        const frames = window.framesSeen.filter(t => t >= start && t <= end + 750);
        const list = performance.getEntriesByType("resource").find(e => e.startTime >= start && e.name.includes(`/api/game/list?list=all&lobby=${lobby}&`));
        return {
          lobby, rows: document.querySelectorAll(".play .shiny-container").length,
          ready: Math.round(end - start), request: Math.round(list.startTime - start),
          maxGap: Math.round(Math.max(...frames.map((t,i) => t - (frames[i-1] || start)))),
        };
      }, { end, lobby }));
    }
    const info = await page.evaluate(() => {
      const resources = performance.getEntriesByType("resource");
      return { bundle: document.querySelector('script[src*="/js/index."]').src.split("/").pop(),
        bootstrap: resources.filter(e => e.name.endsWith("/api/roles/raw")).map(e => e.initiatorType),
        featured: resources.filter(e => e.name.includes("/api/setup/featuredSetup?")).length,
        counts: resources.filter(e => e.name.endsWith("/api/game/openCounts")).length,
        list: resources.filter(e => e.name.includes("/api/game/list?")).length,
        roles: document.querySelectorAll('.play [aria-label^="View role:"]').length,
      };
    });
    assert.deepEqual(errors, []);
    assert(info.roles > 0);
    console.log(JSON.stringify({ port, ...info, results }));
    if (DETAIL) console.log(await page.evaluate(() => performance.getEntriesByType("resource").filter(e => /\/api\/|\.js$|\.css$/.test(e.name)).slice(0,48).map(e => [e.name.split(window.location.origin).pop().slice(0,52),Math.round(e.startTime),Math.round(e.responseEnd),e.encodedBodySize])));
    if (CHECK) {
      assert.deepEqual(info.bootstrap, ["link"], "Preload the role catalog once, before JS initializes");
      assert.equal(info.list, 3);
      assert.equal(info.featured, 1, "Main and Sandbox share a featured category");
      assert.equal(info.counts, 1, "Global counts should not refetch on tab selection");
    }
  } catch (e) {
    console.error(errors, (await page.locator('.play .shiny-container').count()), await page.title());
    throw e;
  } finally { await context.close(); }
}

(async () => {
  const browser = await chromium.launch(GPU ? { headless: false, args: ["--use-gl=angle", "--use-angle=gl"] } : {});
  try {
    const { gpu } = await (await browser.newBrowserCDPSession()).send("SystemInfo.getInfo");
    console.error(browser.version(), gpu.auxAttributes.glRenderer, gpu.featureStatus.gpu_compositing);
    for (const port of ports) await measure(browser, port);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
