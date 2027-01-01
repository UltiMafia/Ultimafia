// Browser regression for the Profile avatar online indicator: the shared
// .status-icon rules in user.css must not override the larger ringed profile
// dot (24px desktop, 16px phone) and hide its status colour behind the border.
//
//   npx rsbuild build --config rsbuild.online-status-test.config.ts
//   PLAYWRIGHT_MODULE=/path/to/playwright node test/run-online-status.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

async function main() {
  assert.ok(process.env.PLAYWRIGHT_MODULE, "Set PLAYWRIGHT_MODULE");
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const directory = path.resolve(
    process.argv[2] || "/tmp/ultimafia-online-status-browser",
  );
  assert.ok(
    fs.existsSync(path.join(directory, "index.html")),
    "Build the online status fixture first.",
  );

  const mime = {
    ".html": "text/html",
    ".js": "application/javascript",
    ".css": "text/css",
    ".png": "image/png",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
  };
  // The Profile route is code-split, so user.css reaches the page as a late
  // stylesheet after MUI's emotion styles. Serve it from the source tree and
  // append it after mount to reproduce that cascade order.
  const userCssPath = path.resolve(__dirname, "../src/css/user.css");
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (pathname === "/__user.css") {
      res.writeHead(200, { "Content-Type": "text/css", "Cache-Control": "no-store" });
      return fs.createReadStream(userCssPath).pipe(res);
    }
    let filename = path.resolve(directory, "." + pathname);
    if (
      !filename.startsWith(directory + path.sep) ||
      !fs.existsSync(filename) ||
      fs.statSync(filename).isDirectory()
    ) {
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

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROMIUM_PATH
        ? { executablePath: process.env.CHROMIUM_PATH }
        : {}),
    });
    const errors = [];
    const appendUserCss = (page) =>
      page.evaluate(
        () =>
          new Promise((resolve, reject) => {
            const link = document.createElement("link");
            link.rel = "stylesheet";
            link.href = "/__user.css";
            link.onload = resolve;
            link.onerror = () => reject(new Error("user.css failed to load"));
            document.head.appendChild(link);
          }),
      );
    const readDot = async (page, key) => {
      const locator = page.locator(`[data-testid="avatar-${key}"] .avatar .status-icon`);
      return locator.evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          width: cs.width,
          height: cs.height,
          backgroundColor: cs.backgroundColor,
          borderTopWidth: cs.borderTopWidth,
          borderTopColor: cs.borderTopColor,
          boxSizing: cs.boxSizing,
        };
      });
    };

    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin + "/");
    await page.waitForFunction(() => window.__onlineStatusReady);
    await page.getByTestId("avatar-online").waitFor();
    await appendUserCss(page);

    const expected = {
      online: { size: "24px", color: "rgb(89, 173, 114)" },
      offline: { size: "24px", color: "rgb(82, 82, 82)" },
      ingame: { size: "24px", color: "rgb(237, 179, 52)" },
    };
    for (const [key, want] of Object.entries(expected)) {
      const dot = await readDot(page, key);
      assert.equal(dot.width, want.size, `${key} indicator width`);
      assert.equal(dot.height, want.size, `${key} indicator height`);
      assert.equal(dot.backgroundColor, want.color, `${key} indicator colour`);
      assert.equal(dot.borderTopWidth, "4px", `${key} indicator ring width`);
      assert.equal(dot.borderTopColor, "rgb(24, 26, 27)", `${key} indicator ring colour`);
      assert.equal(dot.boxSizing, "border-box", `${key} indicator box-sizing`);
    }

    const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
    phone.on("pageerror", (error) => errors.push(error.message));
    await phone.goto(origin + "/");
    await phone.waitForFunction(() => window.__onlineStatusReady);
    await phone.getByTestId("avatar-online").waitFor();
    await appendUserCss(phone);
    const phoneDot = await readDot(phone, "online");
    assert.equal(phoneDot.width, "16px", "phone indicator width");
    assert.equal(phoneDot.height, "16px", "phone indicator height");
    assert.equal(phoneDot.backgroundColor, "rgb(89, 173, 114)", "phone indicator colour");

    assert.deepEqual(errors, []);
    console.log("PASS profile online indicator shows its status colour at the ringed size");
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
