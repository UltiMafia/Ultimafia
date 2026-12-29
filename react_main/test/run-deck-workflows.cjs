const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
const root = process.env.DECK_FIXTURE_OUT || "/tmp/opencode/um-ui/decks";
const mime = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".woff2": "font/woff2", ".png": "image/png", ".webp": "image/webp" };

(async () => {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    let file = path.resolve(root, "." + decodeURIComponent(url.pathname));
    if (!file.startsWith(path.resolve(root) + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory())
      file = path.join(root, "index.html");
    res.setHeader("Content-Type", mime[path.extname(file)] || "application/octet-stream");
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    for (const palette of ["dark", "light"]) for (const width of [320, 390, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      for (const [route, text] of [
        ["/play/decks", "Characters"],
        ["/play/wordDecks", "Words"],
        ["/play/createDeck?edit=character1", "Cover photo"],
        ["/play/createWordDeck?edit=word1", "Cover photo"],
        ["/community/families", "A populated family"],
        ["/learn/glossary", "Glossary"],
        ["/user/settings/family", "Manage Family"],
        ["/policy/moderation", "Mod Actions"],
      ]) {
        await page.goto(origin + route + (route.includes("?") ? "&" : "?") + `palette=${palette}`);
        await page.getByText(text, { exact: true }).first().waitFor();
        if (route.startsWith("/play/createWordDeck")) {
          await page.getByLabel("Deck name").waitFor();
          await page.waitForFunction(() => document.getElementById("deck-name-input")?.value === "Words");
          assert.equal(await page.getByRole("button", { name: "Save changes" }).isEnabled(), true);
        }
        if (route.startsWith("/play/createDeck")) {
          await page.waitForFunction(() => document.getElementById("deck-name-input")?.value === "Characters");
        }
        const overflow = await page.evaluate(() => ({
          width: document.documentElement.scrollWidth,
          viewport: innerWidth,
          elements: [...document.querySelectorAll("body *")].filter((el) => el.getBoundingClientRect().right > innerWidth + 1).slice(0, 8).map((el) => `${el.tagName}.${el.className}`),
        }));
        assert.ok(overflow.width <= overflow.viewport, `${route} overflows at ${width}px: ${JSON.stringify(overflow)}`);
        if (route === "/community/families") {
          assert.equal(await page.getByText("View Family").count(), 0);
          const home = page.getByRole("link", { name: "A populated family", exact: true });
          assert.equal(await home.count(), 1);
          assert.equal(await home.getAttribute("href"), "/user/family/family1");
          assert.equal(await home.evaluate((el) => getComputedStyle(el).textDecorationLine), "none");
        }
        if (route === "/learn/glossary") {
          assert.equal(await page.locator("table").count(), 1);
          assert.equal(await page.locator("table").evaluate((el) => !!el.closest(".paragraph")), false);
        }
        if (route === "/user/settings/family") {
          assert.equal(await page.getByText("0", { exact: true }).count(), 0);
          assert.equal(await page.getByRole("button", { name: "Leave Family" }).count(), 1);
          assert.equal(await page.locator(".MuiDivider-root").count(), 0);
        }
        if (route === "/play/decks" || route === "/play/wordDecks") {
          const cover = page.locator('[data-deck-cover="generated"]').first();
          await cover.waitFor();
          assert.equal(await cover.locator("> *").count(), 4);
          const box = await cover.boundingBox();
          assert.ok(Math.abs(box.width / box.height - 16 / 9) < 0.05, `cover aspect ratio at ${width}px: ${JSON.stringify(box)}`);
          if (route === "/play/wordDecks") {
            assert.deepEqual(await cover.locator("> *").allInnerTexts(), ["Apple", "Banana", "Cherry", "Dragon"]);
          } else {
            assert.deepEqual(await cover.locator("> *").allInnerTexts(), ["P", "P", "P", "P"]);
            assert.equal(
              await page.locator('[data-deck-preview="profile0"]').innerText(),
              "P",
            );
          }
          const expectedPopover =
            route === "/play/decks" ? "Profiles (5)" : "Words (20)";
          const trigger = page.getByRole("button", { name: /^View deck / }).first();
          if (width >= 900) {
            await trigger.hover();
            await page.waitForTimeout(400);
            assert.equal(await page.getByText(expectedPopover, { exact: true }).count(), 0);
            await page.locator("[data-deck-cover]").first().click();
            await page.waitForTimeout(300);
            assert.equal(await page.getByText(expectedPopover, { exact: true }).count(), 0);
          }
          const triggerBox = await trigger.boundingBox();
          await trigger.click();
          await page.getByText(expectedPopover, { exact: true }).last().waitFor();
          if (width >= 900) {
            const popoverBox = await page.locator(".MuiPopover-paper").last().boundingBox();
            assert.ok(
              popoverBox.x >= triggerBox.x - 16 &&
                popoverBox.x <= triggerBox.x + triggerBox.width + 16,
              `popover should align with the deck title at ${width}px: ` +
                JSON.stringify({ triggerBox, popoverBox }),
            );
            assert.ok(
              popoverBox.y >= triggerBox.y &&
                popoverBox.y <= triggerBox.y + triggerBox.height + 40,
              `popover should sit below the deck title at ${width}px: ` +
                JSON.stringify({ triggerBox, popoverBox }),
            );
          }
          await page.mouse.click(2, 2);
          await page.getByText(expectedPopover, { exact: true }).last().waitFor({ state: "hidden" });
          if (route === "/play/wordDecks") {
            const wordRow = page.locator('[data-deck-id="word1"]').first();
            await wordRow.getByRole("button", { name: "Upvote" }).click();
            await page.waitForFunction(() =>
              window.__deckFixture.posts.some(
                (post) =>
                  post.url === "/api/votes" &&
                  post.body.itemType === "wordDeck" &&
                  post.body.item === "word1" &&
                  post.body.direction === 1,
              ),
            );
            await wordRow.getByRole("button", { name: "Votes: 1" }).waitFor();
          }
        }
        if (route === "/policy/moderation") {
          const entry = page.getByText("longmoderationentry".repeat(12), { exact: true });
          await entry.waitFor();
          const bounds = await entry.evaluate((el) => ({ right: el.getBoundingClientRect().right, viewport: innerWidth, height: el.getBoundingClientRect().height, lineHeight: parseFloat(getComputedStyle(el).lineHeight) }));
          assert.ok(bounds.right <= bounds.viewport && bounds.height > bounds.lineHeight, JSON.stringify(bounds));
        }
        if (process.env.SCREENSHOT_DIR) {
          const name = route.split("?")[0].split("/").pop();
          await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, `${name}-${palette}-${width}.png`) });
          if (width < 500) {
            await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
            await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, `${name}-${palette}-${width}-bottom.png`) });
          }
        }
      }
      if (width === 1440) {
        await page.goto(origin + `/user/settings/cookies?palette=${palette}`);
        await page.getByText("Cookie Preferences", { exact: true }).waitFor();
        const settingsBounds = async () => page.getByRole("navigation", { name: "Settings sections" }).evaluate((el) => {
          const bounds = el.getBoundingClientRect();
          return { x: bounds.x, y: bounds.y };
        });
        const cookiesBounds = await settingsBounds();
        if (process.env.SCREENSHOT_DIR) {
          await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, `settings-cookies-${palette}-1440.png`) });
        }
        await page.getByRole("link", { name: "Family", exact: true }).click();
        await page.getByText("Manage Family", { exact: true }).waitFor();
        const familyBounds = await settingsBounds();
        assert.deepEqual(familyBounds, cookiesBounds, `settings navigation shifts between Cookies and Family: ${JSON.stringify({ cookiesBounds, familyBounds })}`);
        if (process.env.SCREENSHOT_DIR) {
          await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, `settings-family-${palette}-1440.png`) });
        }
      }
      await page.goto(origin + `/play/createDeck?edit=character1&palette=${palette}`);
      await page.getByRole("button", { name: "Add card" }).click();
      assert.equal(await page.getByLabel("Card 6 name").inputValue(), "Profile 6");
      await page.getByRole("button", { name: "Save changes" }).click();
      await page.waitForFunction(() => window.__deckFixture.posts.some((p) => p.url === "/api/deck/profiles/create"));
      const posts = await page.evaluate(() => window.__deckFixture.posts);
      assert.equal(posts[0].body.profiles.length, 6);
      assert.equal(posts[1].body["5"].deckId, "character1");
      await page.goto(origin + `/play/createWordDeck?edit=word1&palette=${palette}`);
      await page.waitForFunction(() => document.getElementById("deck-name-input")?.value === "Words");
      await page.getByRole("button", { name: "Save changes" }).click();
      await page.waitForFunction(() => window.__deckFixture.posts.some((p) => p.url === "/api/wordDeck/create"));
      const wordPost = await page.evaluate(() => window.__deckFixture.posts.find((p) => p.url === "/api/wordDeck/create"));
      assert.equal(wordPost.body.words.length, 20);
      await page.goto(origin + `/play/decks?deck=character1&palette=${palette}`);
      await page.getByText("Characters", { exact: true }).waitFor();
      await page.getByRole("tab", { name: "Yours" }).click();
      await page.getByRole("button", { name: "Delete deck" }).waitFor();
      page.once("dialog", (dialog) => dialog.dismiss());
      await page.getByRole("button", { name: "Delete deck" }).click();
      assert.equal(await page.evaluate(() => window.__deckFixture.posts.length), 0);
      await page.goto(origin + `/play/wordDecks?deck=word1&palette=${palette}`);
      await page.getByText("Words", { exact: true }).waitFor();
      await page.getByRole("tab", { name: "Yours" }).click();
      await page.getByRole("button", { name: "Delete deck" }).waitFor();
      page.once("dialog", (dialog) => dialog.dismiss());
      await page.getByRole("button", { name: "Delete deck" }).click();
      assert.equal(await page.evaluate(() => window.__deckFixture.posts.length), 0);
      if (width === 1440 && palette === "dark") {
        await page.goto(origin + "/play/wordDecks?delayVote=1");
        await page.getByRole("button", { name: "Upvote" }).click();
        await page.waitForFunction(() => !!window.__deckFixture.finishVote);
        await page.getByRole("tab", { name: "Yours" }).click();
        const mine = page.locator('[data-deck-id="mine"]');
        await mine.waitFor();
        await page.evaluate(() => window.__deckFixture.finishVote());
        assert.equal(await mine.count(), 1, "late vote replaced the Yours list");
        assert.equal(await page.locator('[data-deck-id="word1"]').count(), 0);

        for (const uncensored of [false, true]) {
          await page.goto(origin + "/play/wordDecks?filterTest=1" + (uncensored ? "&uncensored=1" : ""));
          const row = page.locator('[data-deck-id="word1"]');
          await row.getByRole("button", { name: "View deck Words" }).click();
          const details = page.locator(".MuiPopover-paper").last();
          await details.getByText("Words (20)").waitFor();
          const description = await row.getByText(/^Example:/).innerText();
          assert.equal(description === "Example: shit", uncensored);
          assert.ok((await details.innerText()).includes(description));
          const words = await details.getByText(/, wordb, wordc/).innerText();
          assert.equal(words.startsWith("shit, "), uncensored);
          assert.equal(/\bshit\b/i.test(await row.innerText()), uncensored);
        }
      }
      assert.deepEqual(errors, []);
      await page.close();
      console.log(`PASS deck and directory workflows ${palette} at ${width}px`);
    }
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
