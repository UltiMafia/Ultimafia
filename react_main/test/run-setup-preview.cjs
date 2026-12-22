// Run npm run test:setup-preview:browser with PLAYWRIGHT_MODULE set.
const assert = require("node:assert/strict");
const path = require("node:path");

const directory = "/tmp/opencode/setup-preview-sizing";
const before = process.argv.includes("--before");
const wide = { width: 1440, height: 800 };
const narrow = { width: 920, height: 800 };
const dots = (preview) => preview.getByRole("button", { name: "Show all roles" });
const roles = (preview) => preview.locator(".role.small");

async function measure(preview) {
  return preview.locator(".setup").evaluate((card) => {
    const icons = card.querySelector(".role.small, [aria-label='Show all roles']");
    const row = icons.matches(".role") ? icons.parentElement.parentElement : icons.parentElement;
    const right = row.getBoundingClientRect().right;
    return {
      width: card.getBoundingClientRect().width,
      roles: row.querySelectorAll(".role.small").length,
      dots: Boolean(row.querySelector("[aria-label='Show all roles']")),
      clipped: [...row.children].some((child) =>
        child.getAttribute("aria-hidden") !== "true" && child.getBoundingClientRect().right > right
      ),
    };
  });
}

async function main() {
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: wide, colorScheme: "dark" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.route("http://setup-preview.test/**", (route) => {
      const pathname = new URL(route.request().url()).pathname;
      return route.fulfill({
        path: path.join(directory, "fixture", pathname === "/" ? "index.html" : pathname),
      });
    });
    await page.goto("http://setup-preview.test/");
    await page.evaluate(() => document.fonts.ready);
    const featured = page.getByTestId("featured");
    const game = page.getByTestId("game");
    assert.equal(await roles(featured).count(), 12);
    const initialGame = await measure(game);
    assert.equal(initialGame.roles, 10);
    assert.equal(initialGame.dots, false);

    // The sidebar can change width independently of the viewport.
    const featuredWidth = (width) => featured.evaluate((el, value) => {
      el.style.width = `${value}px`;
    }, width);
    await featuredWidth(422);
    if (!before) await dots(featured).waitFor({ timeout: 2000 });
    await featured.screenshot({ path: `${directory}/${before ? "before" : "after"}-featured.png` });
    const narrowedFeatured = await measure(featured);
    await featuredWidth(660);
    if (!before) await dots(featured).waitFor({ state: "hidden", timeout: 2000 });
    assert.equal((await measure(featured)).roles, 12);

    await page.setViewportSize(narrow);
    if (!before) await dots(game).waitFor({ timeout: 2000 });
    const narrowedGame = await measure(game);
    await page.setViewportSize(wide);
    if (!before) await dots(game).waitFor({ state: "hidden", timeout: 2000 });
    const restoredGame = await measure(game);

    // Starting narrow and then widening also has to recover the full role strip.
    await page.setViewportSize(narrow);
    await page.reload();
    await dots(game).waitFor({ timeout: 2000 });
    await page.setViewportSize(wide);
    if (!before) await dots(game).waitFor({ state: "hidden", timeout: 2000 });
    await game.locator(".setup").screenshot({ path: `${directory}/${before ? "before" : "after"}-game.png` });
    const expandedGame = await measure(game);

    console.log({ narrowedFeatured, initialGame, narrowedGame, restoredGame, expandedGame });
    if (!before) {
      for (const preview of [narrowedFeatured, narrowedGame]) {
        assert.ok(preview.dots);
        assert.equal(preview.clipped, false);
      }
      assert.deepEqual(restoredGame, initialGame);
      assert.deepEqual(expandedGame, initialGame);

      await featuredWidth(210);
      await dots(featured).waitFor({ timeout: 2000 });
      assert.equal((await measure(featured)).clipped, false);
      assert.ok((await dots(featured).boundingBox()).y > (await roles(featured).first().boundingBox()).y);

      await featuredWidth(660);
      await page.setViewportSize({ width: 390, height: 800 });
      await dots(featured).waitFor({ state: "hidden", timeout: 2000 });
      assert.equal(await roles(featured).count(), 12);
      assert.ok((await roles(featured).last().boundingBox()).y > (await roles(featured).first().boundingBox()).y);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
