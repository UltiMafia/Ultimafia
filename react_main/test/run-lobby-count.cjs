// Build rsbuild.lobby-count-test.config.ts first. Uses an isolated Playwright
// installation via PLAYWRIGHT_MODULE. BROWSERS defaults to chromium,firefox;
// CHROMIUM_PATH optionally selects a system Chrome. No backend is needed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

async function main() {
  assert.ok(process.env.PLAYWRIGHT_MODULE, "Set PLAYWRIGHT_MODULE");
  const playwright = require(process.env.PLAYWRIGHT_MODULE);
  const directory = path.resolve(
    process.argv[2] || "/tmp/opencode/ultimafia-lobby-count-browser",
  );
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const filename = path.resolve(directory, "." + pathname);
    if (filename !== directory && !filename.startsWith(directory + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    const file = fs.existsSync(filename) && fs.statSync(filename).isFile()
      ? filename : path.join(directory, "index.html");
    const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
    res.setHeader("Content-Type", mime[path.extname(file)] || "application/octet-stream");
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  let checks = 0;
  try {
    for (const engine of (process.env.BROWSERS || "chromium,firefox").split(",")) {
      const browser = await playwright[engine].launch({
        headless: true,
        ...(engine === "chromium" && process.env.CHROMIUM_PATH
          ? { executablePath: process.env.CHROMIUM_PATH } : {}),
      });
      try {
        for (const mode of ["dark", "light"]) {
          for (const width of [1000, 390]) {
            const page = await browser.newPage({ viewport: { width, height: 800 } });
            const label = `${mode}/${engine}/${width}`;
            const errors = [];
            page.on("pageerror", error => {
              errors.push(error.message);
              console.error(error);
            });
            page.on("console", message => {
              if (message.type() === "error") errors.push(message.text());
            });
            if (process.env.DEBUG) {
              page.on("console", message => console.log(message.type(), message.text()));
              page.on("request", request => console.log("request", request.url()));
            }
            await page.route("**/*", route => {
              const requestUrl = new URL(route.request().url());
              return requestUrl.origin === new URL(url).origin
                ? route.continue() : route.abort();
            });
            await page.route("**/api/game/*/info", route => {
              const id = new URL(route.request().url()).pathname.split("/")[3];
              const finished = id.startsWith("finished");
              // The saved-game endpoint deliberately omits status. Open games
              // return a smaller live count to check that feature still works.
              return route.fulfill({ json: {
                ...(finished ? {} : { status: "Open" }),
                type: "fixture",
                settings: {},
                endTime: finished ? Date.now() - 420000 : 0,
                players: finished ? Array(7).fill({ id: "user", name: "Test" }) : [],
              } });
            });
            await page.goto(`${url}?mode=${mode}`);
            await page.waitForFunction(() => window.__lobbyCountReady);
            const value = id => page.locator(`[data-case="${id}"] progress`)
              .evaluate(el => el.value);
            const style = await page.evaluate(() => {
              const progress = document.querySelector("progress");
              const css = getComputedStyle(progress);
              const resolved = (property) => {
                const probe = document.createElement("div");
                probe.style.color = `var(${property})`;
                document.body.append(probe);
                const color = getComputedStyle(probe).color;
                probe.remove();
                return color;
              };
              const counter = document.querySelector('[data-case="partial"] .player-count');
              const label = counter.querySelector(".player-count-content");
              const parse = (value) => value.match(/[\d.]+/g).slice(0, 4).map(Number);
              const luminance = (value) => {
                const [r, g, b] = parse(value).slice(0, 3).map((n) => n / 255)
                  .map((n) => (n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4));
                return 0.2126 * r + 0.7152 * g + 0.0722 * b;
              };
              const contrast = (a, b) => {
                const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
                return (hi + 0.05) / (lo + 0.05);
              };
              const primary = resolved("--mui-palette-primary-main");
              const schemeText = resolved("--scheme-color-text");
              const schemeSec = resolved("--scheme-color-sec");
              const mix = parseFloat(
                getComputedStyle(counter).getPropertyValue("--player-count-fill-mix")
              ) / 100;
              const [pr, pg, pb] = parse(primary);
              const [sr, sg, sb] = parse(schemeSec);
              const fill = `rgb(${Math.round(pr * mix + sr * (1 - mix))}, ${Math.round(pg * mix + sg * (1 - mix))}, ${Math.round(pb * mix + sb * (1 - mix))})`;
              const labelColor = getComputedStyle(label).color;
              return {
                appearance: css.appearance,
                background: css.backgroundColor,
                color: css.color,
                radius: css.borderRadius,
                overflow: css.overflow,
                expected: { primary, schemeText, schemeSec },
                labelColor,
                mix,
                fill,
                trackContrast: contrast(labelColor, schemeSec),
                fillContrast: contrast(labelColor, fill),
              };
            });
            assert.deepEqual(
              {
                appearance: style.appearance,
                background: style.background,
                color: style.color,
                radius: style.radius,
                overflow: style.overflow,
              },
              {
                appearance: "none",
                background: style.expected.schemeSec,
                color: style.expected.primary,
                radius: "4px",
                overflow: "hidden",
              },
              `${label}: progress uses the scheme track and primary accent`,
            );
            assert.equal(style.labelColor, style.expected.schemeText,
              `${label}: label uses scheme text`);
            assert.ok(style.mix > 0 && style.mix < 1,
              `${label}: progress fill is a tint of the accent (${style.mix})`);
            assert.ok(style.trackContrast >= 4.5,
              `${label}: label contrast on track ${style.trackContrast.toFixed(2)}`);
            assert.ok(style.fillContrast >= 4.5,
              `${label}: label contrast on filled bar ${style.fillContrast.toFixed(2)}`);
            checks++;
            for (const [id, expected] of [
              ["finished", 0], ["finished-with-players", 0],
              ["empty", 0], ["partial", 3], ["full", 7],
            ]) {
              assert.equal(await value(id), expected, `${label}: ${id}`);
              checks++;
            }
            if (process.env.SCREENSHOT_DIR) {
              await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR,
                `lobby-count-${mode}-${engine}-${width}.png`) });
            }
            const labelText = id => page.locator(
              `[data-case="${id}"] .player-count-content`
            ).innerText();
            for (const id of ["finished", "finished-with-players", "partial"]) {
              const box = page.locator(`[data-case="${id}"] .player-count`);
              const textBefore = await labelText(id);
              await box.click();
              await page.getByText(`Game ${id}`, { exact: true }).waitFor();
              assert.equal(await value(id), 0, `${label}: ${id} after opening details`);
              const textAfter = await labelText(id);
              assert.equal(textAfter.replace(/\s+/g, " "),
                id === "partial" ? "0/7 2" : textBefore.replace(/\s+/g, " "));
              checks += 2;
              await page.keyboard.press("Escape");
              await page.getByText(`Game ${id}`, { exact: true }).waitFor({ state: "hidden" });
              assert.equal(await value(id), 0, `${label}: ${id} after closing details`);
              checks++;
            }
            assert.deepEqual(errors, [], `${label}: no page errors`);
            checks++;
            console.log(`ok ${label}: styling, accents, contrast, fills, finished clicks, live count, details`);
            await page.close();
          }
        }
      } finally {
        await browser.close();
      }
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
  console.log(`${checks} checks passed`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
