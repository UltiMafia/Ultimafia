const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const root = "/tmp/opencode/shine-overflow-browser";
const mime = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".webp": "image/webp",
};

async function main() {
  assert.ok(process.env.PLAYWRIGHT_MODULE, "Set PLAYWRIGHT_MODULE");
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(
      new URL(req.url, "http://localhost").pathname,
    );
    let file = path.resolve(root, "." + pathname);
    if (
      !file.startsWith(root + path.sep) ||
      !fs.existsSync(file) ||
      fs.statSync(file).isDirectory()
    ) {
      file = path.join(root, "index.html");
    }
    res.setHeader(
      "Content-Type",
      mime[path.extname(file)] || "application/octet-stream",
    );
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH }
      : {}),
  });

  try {
    for (const palette of ["dark", "light"]) {
    for (const mode of [
      { label: "desktop", mobile: false, width: 1280, height: 900 },
      { label: "phone", mobile: true, width: 390, height: 844 },
    ]) {
      const label = `${palette} ${mode.label}`;
      const page = await browser.newPage({
        viewport: { width: mode.width, height: mode.height },
      });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const query = `?palette=${palette}${mode.mobile ? "&mobile=1" : ""}`;
      await page.goto(origin + "/" + query);
      await page.waitForFunction(() => window.__shineFixtureReady);
      await page.locator(".trophy-tile-prestige").waitFor();
      await page.locator(".shiny").waitFor();

      const colors = await page.evaluate(() => {
        const row = document.querySelector(".shiny-container > .MuiStack-root");
        const card = document.querySelector(".setup.MuiCard-root");
        const inner = card.querySelector(".MuiStack-root");
        const rowStyle = getComputedStyle(row);
        return {
          rowBg: rowStyle.backgroundColor,
          cardBg: getComputedStyle(card).backgroundColor,
          innerBg: getComputedStyle(inner).backgroundColor,
          rowColor: rowStyle.color,
        };
      });
      assert.equal(
        colors.rowBg,
        palette === "light" ? "rgb(12, 12, 12)" : "rgba(12, 12, 12, 0.6)",
        `${label}: competitive row background`,
      );
      assert.equal(
        colors.innerBg,
        "rgba(0, 0, 0, 0.4)",
        `${label}: competitive setup background`,
      );
      assert.equal(
        colors.cardBg,
        palette === "light" ? "rgb(18, 18, 18)" : "rgb(18, 18, 18)",
        `${label}: setup card stays on the scheme paper color`,
      );
      if (palette === "light") {
        assert.equal(
          colors.rowColor,
          "rgb(255, 255, 255)",
          `${label}: competitive row uses light text on its dark surface`,
        );
      }

      const result = await page.evaluate(() => {
        const animations = document.getAnimations();
        const prestige = animations.find(
          (animation) => animation.animationName === "prestige-sheen",
        );
        const competitive = animations.find(
          (animation) => animation.animationName === "move",
        );
        const tile = document.querySelector(".trophy-tile-prestige");
        const pseudo = getComputedStyle(tile, "::before");
        const scroller = document.querySelector(".site-wrapper");
        const samples = [];
        for (let time = 0; time <= 4200; time += 200) {
          for (const animation of animations) {
            animation.pause();
            animation.currentTime = time;
          }
          void document.body.offsetWidth;
          samples.push({
            time,
            documentWidth: document.documentElement.scrollWidth,
            viewportWidth: innerWidth,
            scrollerWidth: scroller.scrollWidth,
            scrollerClientWidth: scroller.clientWidth,
            tileRight: tile.getBoundingClientRect().right,
            tileOverflowX: getComputedStyle(tile).overflowX,
          });
        }
        return {
          hasPrestige: !!prestige,
          hasCompetitive: !!competitive,
          pseudoDisplay: pseudo.display,
          pseudoAnimation: pseudo.animationName,
          samples,
        };
      });

      assert.equal(result.hasPrestige, true, `${label}: prestige animation exists`);
      assert.equal(result.hasCompetitive, true, `${label}: competitive animation exists`);
      assert.notEqual(result.pseudoDisplay, "none", `${label}: prestige glow is visible`);
      assert.equal(result.pseudoAnimation, "prestige-sheen", `${label}: prestige glow animates`);
      for (const sample of result.samples) {
        assert.ok(
          sample.documentWidth <= sample.viewportWidth,
          `${label} ${sample.time}ms: document overflows ${JSON.stringify(sample)}`,
        );
        assert.ok(
          sample.scrollerWidth <= sample.scrollerClientWidth,
          `${label} ${sample.time}ms: scroll container overflows ${JSON.stringify(sample)}`,
        );
        assert.notEqual(sample.tileOverflowX, "visible", `${label} ${sample.time}ms: prestige tile clips its sheen ${JSON.stringify(sample)}`);
      }
      if (process.env.SCREENSHOT_DIR) {
        await page.evaluate(() => {
          for (const animation of document.getAnimations()) {
            if (animation.animationName === "prestige-sheen") animation.currentTime = 2100;
            if (animation.animationName === "move") animation.currentTime = 3500;
          }
        });
        await page.screenshot({
          path: path.join(process.env.SCREENSHOT_DIR, `shine-${palette}-${mode.label}.png`),
        });
      }
      assert.deepEqual(errors, [], `${label}: no page errors`);
      await page.close();
      console.log(`PASS shine overflow ${label} at ${mode.width}px`);
    }
    }
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
