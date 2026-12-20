// Local real-component fixture only. No live backend requests.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), http = require("node:http");
const directory = process.argv[2] || process.env.FORUM_THREAD_FIXTURE_DIR || "/tmp/ultimafia-forum-thread-browser";
const playwrightPath = process.argv[3] || process.env.PLAYWRIGHT_MODULE;
const executablePath = process.argv[4] || process.env.CHROMIUM_PATH;
if (!playwrightPath) throw new Error("Set PLAYWRIGHT_MODULE to an isolated Playwright installation.");
const { chromium } = require(playwrightPath);
const TYPE_TEXT = "The Doctor watched the Janitor.";

(async () => {
  const server = http.createServer((req, res) => {
    let file = path.resolve(directory, "." + decodeURIComponent(new URL(req.url, "http://localhost").pathname));
    if (!file.startsWith(path.resolve(directory) + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(directory, "index.html");
    res.setHeader("Content-Type", ({ ".js": "application/javascript", ".css": "text/css", ".html": "text/html", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml" })[path.extname(file)] || "application/octet-stream");
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  const results = [];
  const metrics = {};
  const test = async (name, fn) => {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    await page.route("**/*", (route) => route.request().url().startsWith("http://127.0.0.1:") ? route.continue() : route.abort());
    try {
      await page.goto("http://127.0.0.1:" + server.address().port);
      await page.waitForFunction(() => window.__forumThreadReady === true);
      await page.locator(".replies .post").first().waitFor();
      await fn(page);
      assert.deepEqual(errors, []);
      results.push({ name, pass: true });
    } catch (error) {
      results.push({ name, pass: false, error: error.message });
    } finally {
      await context.close();
    }
  };
  const openComposer = async (page) => {
    await page.locator(".reply-form textarea").waitFor();
    await page.locator(".reply-form textarea").focus();
  };
  try {
    browser = await chromium.launch({ headless: true, executablePath });
    await test("typing keeps the long reply list untouched", async (page) => {
      await openComposer(page);
      const postCount = await page.locator(".post").count();
      await page.evaluate(() => {
        window.__threadPerf = { mutations: 0, postMutations: 0, longTasks: [] };
        const repliesEl = document.querySelector(".replies");
        window.__threadPerfObserver = new MutationObserver((records) => {
          window.__threadPerf.mutations += records.length;
          for (const record of records) {
            const node = record.target.nodeType === 1 ? record.target : record.target.parentElement;
            if (node && node.closest(".post")) window.__threadPerf.postMutations += 1;
          }
        });
        window.__threadPerfObserver.observe(repliesEl, { subtree: true, childList: true, characterData: true, attributes: true });
        try {
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) window.__threadPerf.longTasks.push(Math.round(entry.duration));
          }).observe({ entryTypes: ["longtask"] });
        } catch {}
      });
      const timings = [];
      for (const char of TYPE_TEXT) {
        const start = process.hrtime.bigint();
        await page.keyboard.type(char);
        timings.push(Number(process.hrtime.bigint() - start) / 1e6);
      }
      await page.waitForTimeout(100);
      const snapshot = await page.evaluate(() => ({
        value: document.querySelector(".reply-form textarea").value,
        ...window.__threadPerf,
      }));
      const sorted = [...timings].sort((a, b) => a - b);
      metrics.typing = {
        posts: postCount,
        chars: TYPE_TEXT.length,
        medianMs: +sorted[Math.floor(sorted.length / 2)].toFixed(1),
        p95Ms: +sorted[Math.floor(sorted.length * 0.95)].toFixed(1),
        maxMs: +sorted[sorted.length - 1].toFixed(1),
        totalMs: +timings.reduce((sum, value) => sum + value, 0).toFixed(1),
        postMutations: snapshot.postMutations,
        allMutations: snapshot.mutations,
        longTasks: snapshot.longTasks,
      };
      assert.equal(snapshot.value, TYPE_TEXT);
      assert.equal(postCount, 20);
      assert.equal(snapshot.postMutations, 0, "typing re-rendered reply posts: " + JSON.stringify(metrics.typing));
    });
    await test("in-page per-keystroke input latency", async (page) => {
      await openComposer(page);
      const stats = await page.evaluate(async (text) => {
        const textarea = document.querySelector(".reply-form textarea");
        textarea.focus();
        const longTasks = [];
        try {
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) longTasks.push(Math.round(entry.duration));
          }).observe({ entryTypes: ["longtask"] });
        } catch {}
        const timings = [];
        for (const char of text) {
          const start = performance.now();
          if (!document.execCommand("insertText", false, char)) throw new Error("insertText rejected " + char);
          timings.push(performance.now() - start);
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
        const sorted = [...timings].sort((a, b) => a - b);
        return {
          value: textarea.value,
          medianMs: +sorted[Math.floor(sorted.length / 2)].toFixed(2),
          p95Ms: +sorted[Math.floor(sorted.length * 0.95)].toFixed(2),
          maxMs: +sorted[sorted.length - 1].toFixed(2),
          totalMs: +timings.reduce((sum, value) => sum + value, 0).toFixed(2),
          longTasks,
        };
      }, TYPE_TEXT);
      metrics.inPageTyping = stats;
      assert.equal(stats.value, TYPE_TEXT);
      assert.equal(stats.longTasks.length, 0, "typing produced long tasks: " + JSON.stringify(stats));
    });
    await test("hovering a name neither steals focus nor scrolls the page", async (page) => {
      await openComposer(page);
      const state = await page.evaluate(() => {
        const textarea = document.querySelector(".reply-form textarea");
        textarea.focus();
        const scroller = document.scrollingElement;
        scroller.scrollTop = Math.min(1800, scroller.scrollHeight - innerHeight - 100);
        return { scrollTop: scroller.scrollTop, active: document.activeElement === textarea };
      });
      assert.equal(state.active, true);
      const target = await page.evaluate(() => {
        const els = [...document.querySelectorAll(".post .name-with-avatar")];
        for (const el of els) {
          const rect = el.getBoundingClientRect();
          if (rect.top > 80 && rect.bottom < innerHeight - 40 && rect.width > 20) {
            return { x: rect.left + 20, y: rect.top + rect.height / 2 };
          }
        }
        return null;
      });
      assert.ok(target, "no visible name in viewport to hover");
      await page.mouse.move(target.x, target.y);
      await page.waitForTimeout(300);
      const hovered = await page.evaluate(() => ({
        scrollTop: document.scrollingElement.scrollTop,
        active: document.activeElement && document.activeElement.tagName + "." + document.activeElement.className,
        popover: Boolean(document.querySelector(".MuiPopover-root")),
        textareaFocused: document.activeElement === document.querySelector(".reply-form textarea"),
        maxScroll: document.scrollingElement.scrollHeight - innerHeight,
      }));
      metrics.hoverWithTextareaFocused = { ...state, ...hovered };
      await page.mouse.move(5, 5);
      await page.waitForTimeout(300);
      const left = await page.evaluate(() => ({
        scrollTop: document.scrollingElement.scrollTop,
        active: document.activeElement && document.activeElement.tagName + "." + document.activeElement.className,
        popover: Boolean(document.querySelector(".MuiPopover-root")),
        textareaFocused: document.activeElement === document.querySelector(".reply-form textarea"),
        maxScroll: document.scrollingElement.scrollHeight - innerHeight,
      }));
      metrics.hoverLeaveWithTextareaFocused = left;

      const beforeProbeHover = await page.evaluate(() => {
        const probe = document.getElementById("top-focus-probe");
        probe.focus({ preventScroll: true });
        const scroller = document.scrollingElement;
        scroller.scrollTop = Math.min(1500, scroller.scrollHeight - innerHeight - 100);
        return { scrollTop: scroller.scrollTop, probeFocused: document.activeElement === probe };
      });
      assert.equal(beforeProbeHover.probeFocused, true, "top focus probe did not take focus");
      await page.waitForTimeout(100);
      const target2 = await page.evaluate(() => {
        const els = [...document.querySelectorAll(".post .name-with-avatar")];
        for (const el of els) {
          const rect = el.getBoundingClientRect();
          if (rect.top > 80 && rect.bottom < innerHeight - 40 && rect.width > 20) {
            return { x: rect.left + 20, y: rect.top + rect.height / 2 };
          }
        }
        return null;
      });
      assert.ok(target2);
      await page.mouse.move(target2.x, target2.y);
      await page.waitForTimeout(300);
      const whileProbeHover = await page.evaluate(() => ({
        scrollTop: document.scrollingElement.scrollTop,
        active: document.activeElement && document.activeElement.tagName + "#" + document.activeElement.id,
        popover: Boolean(document.querySelector(".MuiPopover-root")),
        probeFocused: document.activeElement === document.getElementById("top-focus-probe"),
      }));
      await page.mouse.move(5, 5);
      await page.waitForTimeout(300);
      const afterLeave = await page.evaluate(() => ({
        scrollTop: document.scrollingElement.scrollTop,
        active: document.activeElement && document.activeElement.tagName + "#" + document.activeElement.id,
        probeFocused: document.activeElement === document.getElementById("top-focus-probe"),
        popover: Boolean(document.querySelector(".MuiPopover-root")),
      }));
      metrics.hoverLeaveWithTopProbeFocused = { ...beforeProbeHover, whileProbeHover, ...afterLeave };

      assert.equal(hovered.popover, true, "hovering did not open the name popover");
      assert.equal(left.popover, false);
      assert.equal(hovered.textareaFocused, true, "hover popover stole focus from the reply box");
      assert.equal(left.textareaFocused, true, "reply box lost focus after leaving the hovered name");
      assert.equal(left.scrollTop, state.scrollTop, "leaving a hovered name scrolled the page to the reply box");
      assert.equal(whileProbeHover.probeFocused, true, "hover popover changed focus away from the previously focused element");
      assert.equal(afterLeave.probeFocused, true, "focus was not kept on the previously focused element after leaving the hovered name");
      assert.equal(afterLeave.scrollTop, beforeProbeHover.scrollTop, "leaving a hovered name scrolled back to the top-focused element");
    });
    await test("clicking a name still opens the profile popover", async (page) => {
      await page.locator(".post .name-with-avatar").first().click();
      await page.locator(".miniprofile").waitFor();
      await page.mouse.move(5, 5);
      assert.equal(await page.locator(".MuiPopover-root").count(), 1);
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector(".MuiPopover-root"));
    });
    console.log(JSON.stringify({ fixture: directory, metrics, results }, null, 2));
    process.exitCode = results.every((result) => result.pass) ? 0 : 1;
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => { console.error(error); process.exitCode = 2; });
