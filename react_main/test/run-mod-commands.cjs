// Regression for the Ban and Unban mod command forms: each has User, its type
// select (only real ban types), its own scope select defaulting to "linked",
// and Ban keeps Length and Reason. Also checks the ban appeal tally wording.
//
//   npx rsbuild build --config rsbuild.mod-commands-test.config.ts
//   PLAYWRIGHT_MODULE=/path/to/playwright node test/run-mod-commands.cjs
//
// Uses an isolated Playwright install (PLAYWRIGHT_MODULE; CHROMIUM_PATH is
// optional), serves the build on loopback and blocks every other request.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const BAN_TYPES = ["forum", "chat", "game", "ranked", "competitive", "site"];
const SCOPES = ["linked", "single"];

function watchPage(page, errors) {
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.text().includes("Blocked aria-hidden")) errors.push("hidden focus");
  });
  return page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === "data:" || (url.hostname === "127.0.0.1" && !url.pathname.startsWith("/api/"))) {
      return route.continue();
    }
    errors.push(`unexpected request ${url.origin}${url.pathname}`);
    return route.abort();
  });
}

async function checkDrawers(browser, origin, errors) {
  for (const [title, label, route] of [
    ["Moderation commands", "Open moderation commands", "/?"],
    ["Game type", "Choose game type", "/play/create?game=Chess&"],
  ]) {
    for (const [width, height, palette, offset] of [
      [1440, 900, "dark", 240],
      [1440, 900, "light", 64],
      [390, 844, "dark", 0],
      [320, 700, "light", 0],
    ]) {
      const page = await browser.newPage({ viewport: { width, height } });
      page.setDefaultTimeout(5000);
      await watchPage(page, errors);
      try {
        await page.goto(new URL(`${route}palette=${palette}`, origin).href);
        if (offset === 64) await page.getByRole("button", { name: "Collapse sidebar" }).click();

        const trigger = page.getByRole("button", { name: label });
        const edge = await page.locator(".contextual-drawer-edge").boundingBox();
        assert.equal(edge.x, offset);
        assert.equal(edge.width, 10);
        assert.equal(edge.height, height);
        const { x, width: buttonWidth, height: buttonHeight } = await trigger.boundingBox();
        assert.deepEqual([x, buttonWidth, buttonHeight], [offset + 8, 44, 44]);
        const { width: iconWidth, height: iconHeight } = await trigger.locator("img").boundingBox();
        assert.deepEqual([iconWidth, iconHeight], [24, 24]);
        const fill = await trigger.evaluate((node) => getComputedStyle(node).backgroundColor);
        await trigger.hover();
        await page.waitForFunction(({ label, fill }) => {
          const button = document.querySelector(`button[aria-label="${label}"]`);
          const color = getComputedStyle(button).backgroundColor;
          if (color === fill) return false;
          const canvas = document.createElement("canvas").getContext("2d");
          canvas.fillStyle = color;
          canvas.fillRect(0, 0, 1, 1);
          return canvas.getImageData(0, 0, 1, 1).data[3] === 255;
        }, { label, fill });

        const screenshots = process.env.SIDEBAR_SCREENSHOTS;
        const screenshotName = `${title.toLowerCase().replaceAll(" ", "-")}-${width}-${palette}`;
        if (screenshots) {
          await page.screenshot({ path: path.join(screenshots, `after-${screenshotName}-hover.png`), animations: "disabled" });
        }

        const panel = page.getByRole("dialog", { name: title, exact: true });
        if (offset && screenshots) {
          const session = await page.context().newCDPSession(page);
          await session.send("Animation.setPlaybackRate", { playbackRate: 0.2 });
          await trigger.press("Enter");
          await page.waitForFunction(({ title, offset }) => {
            const panel = document.querySelector(`[role="dialog"][aria-label="${title}"]`);
            const left = panel?.getBoundingClientRect().left;
            return left > offset - 160 && left < offset - 60;
          }, { title, offset });
          await page.screenshot({ path: path.join(screenshots, `after-${screenshotName}-sliding.png`) });
          await session.send("Animation.setPlaybackRate", { playbackRate: 1 });
        } else {
          await trigger.press("Enter");
        }
        await panel.getByRole("heading", { name: title }).waitFor();
        await page.waitForFunction(({ title, offset }) => {
          const panel = document.querySelector(`[role="dialog"][aria-label="${title}"]`);
          return Math.abs(panel.getBoundingClientRect().left - offset) < 1;
        }, { title, offset });
        assert.equal(Math.round((await panel.boundingBox()).width), 240);
        if (offset) {
          const rail = await page.locator("aside").boundingBox();
          assert.equal(rail.x + rail.width, offset);
          const backdrop = await page.locator(".MuiDrawer-root .MuiBackdrop-root").boundingBox();
          assert.equal(backdrop.x, offset);
          const mask = await page.locator(".MuiDrawer-root:visible").evaluate((node) => getComputedStyle(node).maskImage);
          assert.match(mask, new RegExp(`transparent ${offset}px|rgba\\(0, 0, 0, 0\\) ${offset}px`));
        }
        if (screenshots) {
          await page.screenshot({ path: path.join(screenshots, `after-${screenshotName}-open.png`), animations: "disabled" });
        }
        if (title === "Game type" && width <= 390) {
          await panel.getByText("Chess", { exact: true }).scrollIntoViewIfNeeded();
          const heading = await panel.getByRole("heading").boundingBox();
          assert.ok(heading.y >= 0 && heading.y + heading.height <= 40);
          if (screenshots) {
            await page.screenshot({ path: path.join(screenshots, `after-${screenshotName}-bottom.png`), animations: "disabled" });
          }
        }
        const captureExit = screenshots && title === "Moderation commands" && offset === 240;
        const exitSession = captureExit ? await page.context().newCDPSession(page) : null;
        if (exitSession) await exitSession.send("Animation.setPlaybackRate", { playbackRate: 0.2 });
        await panel.getByRole("button", { name: "Close", exact: true }).click();
        // Use the DOM while the exiting dialog is leaving the accessibility tree.
        await page.waitForFunction(({ title, offset }) => {
          const panel = document.querySelector(`[role="dialog"][aria-label="${title}"]`);
          const left = panel?.getBoundingClientRect().left;
          return left > offset - 200 && left < offset - 10;
        }, { title, offset });
        if (exitSession) {
          await page.screenshot({ path: path.join(screenshots, `after-${screenshotName}-closing.png`) });
          await exitSession.send("Animation.setPlaybackRate", { playbackRate: 1 });
        }
        await panel.waitFor({ state: "hidden" });
        if (title === "Moderation commands") {
          await page.locator('[role="dialog"][aria-label="Moderation commands"]').waitFor({ state: "detached" });
        }
        await trigger.evaluate((node) => {
          if (node !== document.activeElement) throw new Error("Close did not restore trigger focus");
        });

        const historyLength = await page.evaluate(() => history.length);
        await page.waitForFunction(({ offset, height }) => {
          const hit = document.elementFromPoint(offset + 4, height / 3);
          return hit?.matches(".contextual-drawer-edge, .PrivateSwipeArea-root");
        }, { offset, height });
        await page.mouse.click(offset + 4, height / 3);
        if (title === "Game type") {
          await panel.getByText("Battleship", { exact: true }).click();
          await panel.waitFor({ state: "hidden" });
          assert.equal(new URL(page.url()).searchParams.get("game"), "Battleship");
          assert.equal(await page.evaluate(() => history.length), historyLength);
        } else {
          await panel.waitFor();
          await page.mouse.click(width - 10, height / 2);
          await panel.waitFor({ state: "hidden" });
        }

        if (title === "Game type" && width === 390) {
          const session = await page.context().newCDPSession(page);
          await session.send("Emulation.setTouchEmulationEnabled", { enabled: true });
          const y = Math.round(height / 3);
          await page.waitForFunction((y) => document.elementFromPoint(2, y)?.classList.contains("PrivateSwipeArea-root"), y);
          await page.evaluate(() => {
            window.touchTrace = [];
            for (const event of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
              document.addEventListener(event, (event) => window.touchTrace.push([event.type, event.changedTouches[0]?.clientX]), { passive: true });
            }
          });
          await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 2, y }] });
          for (const x of [20, 80, 150, 220]) {
            await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
          }
          await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          await panel.waitFor().catch(async (error) => {
            throw new Error(`Swipe did not open drawer: ${JSON.stringify(await page.evaluate(() => window.touchTrace))}`, { cause: error });
          });
          await panel.getByRole("button", { name: "Close", exact: true }).click();
          await panel.waitFor({ state: "hidden" });
        }
      } catch (error) {
        throw new Error(`${title} at ${width}px (${palette}): ${errors.join("; ") || error.message}`, { cause: error });
      } finally {
        await page.close();
      }
    }
    console.log(`PASS ${title}: shared controls on expanded desktop, collapsed desktop and phones`);
  }
}

async function main() {
  if (!process.env.PLAYWRIGHT_MODULE)
    throw new Error("Set PLAYWRIGHT_MODULE to an isolated Playwright installation.");
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const directory = path.resolve(process.argv[2] || "/tmp/ultimafia-mod-commands-browser");
  if (!fs.existsSync(path.join(directory, "index.html")))
    throw new Error("Build the mod commands fixture first.");
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    let filename = path.resolve(directory, "." + pathname);
    if (!filename.startsWith(directory + path.sep) || !fs.existsSync(filename) || fs.statSync(filename).isDirectory())
      filename = path.join(directory, "index.html");
    const type = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css" }[path.extname(filename)] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    fs.createReadStream(filename).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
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
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    });
    const page = await browser.newPage();
    const errors = [];
    await watchPage(page, errors);
    await page.goto(url);
    await page.waitForFunction(() => window.__modCommandsReady && window.__modCommands, null, { timeout: 10000 });
    const { Ban, Unban, SetProfileLock } = await page.evaluate(() => window.__modCommands);
    const tally = await page.evaluate(() => window.__tally);

    for (const [name, args, scopeLabel, rest] of [
      ["Ban", Ban, "Ban Scope", ["length", "reason"]],
      ["Unban", Unban, "Unban Scope", []],
    ]) {
      check(`${name}: fields in order`, () =>
        assert.deepEqual(args.map((a) => a.name), ["userId", "banType", "scope", ...rest]));
      check(`${name}: Ban Type lists only ban types`, () => {
        const banType = args.find((a) => a.name === "banType");
        assert.equal(banType.label, "Ban Type");
        assert.deepEqual(banType.options, BAN_TYPES);
        assert.ok(!banType.optionLabels.some((l) => /scope/i.test(String(l))));
      });
      check(`${name}: has its own ${scopeLabel} select defaulting to linked`, () => {
        const scope = args.find((a) => a.name === "scope");
        assert.equal(scope.label, scopeLabel);
        assert.equal(scope.type, "select");
        assert.deepEqual(scope.options, SCOPES);
        assert.equal(scope.default, "linked");
      });
    }
    check("profile locks use checkboxes with all content selected by default", () => {
      assert.deepEqual(SetProfileLock.map((a) => a.name), ["userId", "contentTypes", "locked"]);
      const contentTypes = SetProfileLock.find((a) => a.name === "contentTypes");
      assert.equal(contentTypes.type, "checkboxes");
      assert.deepEqual(contentTypes.options, ["name", "avatar", "banner"]);
      assert.deepEqual(contentTypes.default, ["name", "avatar", "banner"]);
    });
    check("tally wording says how many votes each outcome needs", () =>
      assert.deepEqual(tally, [
        "2 admins: accept 1 of 2 needed, deny 0 of 1 needed",
        "1 admin: accept 0 of 1 needed, deny 1 of 1 needed",
        "0 admins: nobody can vote",
      ]));
    let lockRequestBody;
    let lockRequestReceived;
    const lockRequest = new Promise((resolve) => {
      lockRequestReceived = resolve;
    });
    await page.route("**/api/mod/setProfileLock", async (route) => {
      lockRequestBody = route.request().postDataJSON();
      lockRequestReceived();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          contentTypes: lockRequestBody.contentTypes,
          locked: lockRequestBody.locked === true || lockRequestBody.locked === "true",
        }),
      });
    });

    const trigger = page.getByRole("button", { name: "Open moderation commands", exact: true });
    await trigger.press("Enter");
    const search = page.getByPlaceholder(/Command Name/);
    const ban = page.getByRole("button", { name: "Ban", exact: true });
    await ban.waitFor({ timeout: 5000 });
    await search.fill("no such command");
    await ban.waitFor({ state: "hidden" });
    const searchVisible = await search.isVisible();
    check("empty command search stays open", () => assert.ok(searchVisible));
    await search.fill("");
    await ban.press("Enter");
    const command = page.getByRole("dialog", { name: "", exact: true });
    await command.waitFor({ timeout: 5000 });
    await page.keyboard.press("Escape");
    await command.waitFor({ state: "hidden", timeout: 5000 });
    await page.waitForFunction(() => document.activeElement.textContent === "Ban");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement.getAttribute("aria-label") === "Open moderation commands");
    const focused = await trigger.evaluate((node) => node === document.activeElement);
    check("Escape restores focus to the profile trigger", () => assert.ok(focused));

    await trigger.press("Enter");
    await page.getByRole("button", { name: "Set Profile Lock", exact: true }).click();
    const profileDialog = page.getByRole("dialog", { name: "", exact: true });
    await profileDialog.waitFor({ timeout: 5000 });
    const nameLock = profileDialog.getByRole("checkbox", { name: "Name", exact: true });
    const avatarLock = profileDialog.getByRole("checkbox", { name: "Profile Picture", exact: true });
    const bannerLock = profileDialog.getByRole("checkbox", { name: "Banner", exact: true });
    const defaultChecked = await Promise.all(
      [nameLock, avatarLock, bannerLock].map((checkbox) => checkbox.isChecked())
    );
    check("profile lock dialog selects all three checkboxes", () =>
      assert.deepEqual(defaultChecked, [true, true, true]));
    if (process.env.MOD_COMMAND_SCREENSHOTS) {
      await profileDialog.screenshot({
        path: path.join(process.env.MOD_COMMAND_SCREENSHOTS, "profile-lock-checkboxes.png"),
        animations: "disabled",
      });
    }
    await bannerLock.uncheck();
    await profileDialog.getByRole("button", { name: "Execute", exact: true }).click();
    await lockRequest;
    check("unchecking Banner submits only Name and Profile Picture", () =>
      assert.deepEqual(lockRequestBody, {
        userId: "fixture",
        contentTypes: ["name", "avatar"],
        locked: "true",
      }));

    await checkDrawers(browser, url, errors);
    check("no page errors or unexpected requests", () => assert.deepEqual(errors, []));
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
