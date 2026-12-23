// Run against the local development client in a fresh guest context.
// PLAYWRIGHT_MODULE=/path/to/playwright npm run test:site-scroll:browser
const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function check(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 720 } });
  page.setDefaultTimeout(10000);
  const phone = width < 900;
  const scroller = page.locator(phone ? ".site-wrapper" : "html");
  const at = async (top) => {
    await page.waitForFunction(
      ({ phone, top }) => {
        const el = phone ? document.querySelector(".site-wrapper") : document.scrollingElement;
        return el.scrollTop === top && el.scrollHeight > el.clientHeight + 1200;
      },
      { phone, top },
    );
  };
  const scroll = async (top) => {
    await scroller.evaluate((el, y) => {
      el.scrollTop = y;
      // Let the browser dispatch the scroll before navigating away.
      return new Promise(requestAnimationFrame);
    }, top);
    await at(top);
  };
  await page.goto("http://localhost:3001/policy/privacy");
  await page.getByText("Reject", { exact: true }).click();
  await page.locator('[role="dialog"]').waitFor({ state: "hidden" });
  const dismiss = page.locator(".remote-backend-banner button");
  if (await dismiss.isVisible()) await dismiss.click();
  await at(0);
  await scroll(1200);
  if (phone) await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.locator('a[href="/policy/rules"]').click();
  await page.waitForURL("**/policy/rules");
  await at(0);
  await scroll(550);
  await page.goBack();
  await page.waitForURL("**/policy/privacy");
  await at(1200);
  await page.goForward();
  await page.waitForURL("**/policy/rules");
  await at(550);

  if (!phone) {
    // Both pages are already loaded. Catch a stale offset at commit even
    // when a passive effect would fix it before the next Playwright call.
    await page.evaluate(() => {
      const observer = new MutationObserver(() => {
        if (location.pathname !== "/policy/privacy") return;
        window.privacyCommitTop = window.scrollY;
        observer.disconnect();
      });
      observer.observe(document.querySelector(".inner-container"), {
        childList: true,
        subtree: true,
      });
    });
    await page.locator('a[href="/policy/privacy"]').click();
    await page.waitForURL("**/policy/privacy");
    await at(0);
    assert.equal(await page.evaluate(() => window.privacyCommitTop), 0);
  }
  await page.close();
  console.log(`Passed site navigation and history at ${width}px`);
}

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    for (const width of [1280, 390, 320]) await check(browser, width);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
