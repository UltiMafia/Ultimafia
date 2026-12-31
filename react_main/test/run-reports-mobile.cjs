const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
const root = path.resolve(process.env.REPORTS_FIXTURE_OUT || "/tmp/opencode/reports-mobile/build");
const screenshots = process.env.SCREENSHOT_DIR;
const baseline = process.env.BASELINE === "1";

(async () => {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (pathname.startsWith("/uploads/")) {
      // 1x1 PNG for fixture avatars.
      res.setHeader("Content-Type", "image/png");
      res.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"));
      return;
    }
    let file = path.resolve(root, "." + pathname);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory())
      file = path.join(root, "index.html");
    res.setHeader("Content-Type", ({ ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".woff2": "font/woff2", ".png": "image/png", ".webp": "image/webp" })[path.extname(file)] || "application/octet-stream");
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
  try {
    for (const palette of ["dark", "light"]) for (const width of [320, 390, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/policy/moderation/reports?palette=${palette}`);
      await page.getByText("report-1234567890", { exact: true }).waitFor();
      if (screenshots) {
        await page.screenshot({ path: path.join(screenshots, `${baseline ? "before" : "after"}-${palette}-${width}.png`) });
        if (width < 900) {
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          await page.screenshot({ path: path.join(screenshots, `${baseline ? "before" : "after"}-${palette}-${width}-bottom.png`) });
        }
      }
      if (!baseline) {
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
        const list = width < 900
          ? page.locator('[data-report-id="report-1234567890"]')
          : page.getByRole("table");
        const listBox = await list.boundingBox();
        const fields = await Promise.all(["Status", "Assignee", "Reported User"].map((name) =>
          page.getByRole("combobox", { name, exact: true }).locator("..").boundingBox()
        ));
        const [status, assignee, reportedUser] = fields;
        const aligned = (actual, expected, label) =>
          assert.ok(Math.abs(actual - expected) <= 1, `${label}: ${actual} vs ${expected}`);
        for (const field of fields) {
          aligned(field.height, status.height, "filter height");
          aligned(field.width, status.width, "filter width");
        }
        aligned(status.x, listBox.x, "first filter and list left edge");
        aligned(reportedUser.x + reportedUser.width, listBox.x + listBox.width, "last filter and list right edge");
        if (width < 900) {
          for (const field of fields) aligned(field.x, listBox.x, "mobile filter left edge");
          assert.ok(status.y + status.height < assignee.y);
          assert.ok(assignee.y + assignee.height < reportedUser.y);
        } else {
          for (const field of fields) aligned(field.y, status.y, "desktop filter top edge");
          assert.ok(status.x + status.width < assignee.x);
          assert.ok(assignee.x + assignee.width < reportedUser.x);
        }
        if (width < 900) {
          assert.equal(await page.getByRole("table").count(), 0);
          for (const text of ["ReportedPlayerLongName", "FirstReporterLongName", "SecondReporterLongName", "Harassment and personal attacks", "LongStaffMemberName", "Unassigned"])
            assert.equal(await page.getByText(text, { exact: true }).isVisible(), true, text);
          const card = page.locator('[data-report-id="report-1234567890"]');
          assert.equal(await card.getByRole("link", { name: /ReportedPlayerLongName/ }).getAttribute("href"), "/user/reported1");
          const bounds = await card.evaluate((el) => {
            const frame = el.getBoundingClientRect();
            return [...el.querySelectorAll("a,button,span,p")].filter((node) => {
              const rect = node.getBoundingClientRect();
              return rect.width && (rect.left < frame.left - 1 || rect.right > frame.right + 1);
            }).map((node) => node.textContent);
          });
          assert.deepEqual(bounds, []);
          assert.equal(await card.getByRole("button").count(), 0);
          await card.getByRole("link", { name: /Open report report-1234567890/i }).click();
          await page.waitForURL("**/policy/moderation/reports/report-1234567890");
          assert.ok((await page.evaluate(() => window.__reportsFixture.requests)).includes("/api/mod/reports/report-1234567890"));
          await page.getByText("Report #report-1234567890", { exact: true }).waitFor();
          const historyCard = page.locator('[data-testid="report-history"]');
          await historyCard.waitFor();
          for (const label of ["Status changed", "Assignees changed", "Created", "Investigating game logs", "Report created"]) {
            assert.equal(await historyCard.getByText(label, { exact: true }).isVisible(), true, label);
          }
          assert.equal(await historyCard.getByText("status_change", { exact: false }).count(), 0);
          assert.equal(await historyCard.getByRole("link", { name: "LongStaffMemberName" }).first().getAttribute("href"), "/user/staff1");
          const historyOverflow = await historyCard.evaluate((el) => {
            const frame = el.getBoundingClientRect();
            return [...el.querySelectorAll("a,span,p,div")].filter((node) => {
              const rect = node.getBoundingClientRect();
              return rect.width && rect.right > frame.right + 1;
            }).map((node) => node.textContent);
          });
          assert.deepEqual(historyOverflow, []);
          if (screenshots) {
            await historyCard.scrollIntoViewIfNeeded();
            await historyCard.screenshot({ path: path.join(screenshots, `history-${palette}-${width}.png`) });
          }
          await page.locator(".verdict-item").first().waitFor();
          await page.locator(".verdict-item").first().click();
          const dialog = page.getByRole("dialog");
          await dialog.getByRole("heading", { name: "Insufficient Participation (ISP) (2nd Offense)" }).waitFor();
          assert.equal(await dialog.getByText("Reported By", { exact: true }).isVisible(), true);
          const reportIdLink = dialog.getByRole("link", { name: "report-complete-1", exact: true });
          assert.equal(await reportIdLink.getAttribute("href"), "/policy/moderation/reports/report-complete-1");
          const reporterAvatar = dialog.locator('[href="/user/reporter1"] img.avatar-img');
          await reporterAvatar.waitFor();
          assert.match(await reporterAvatar.getAttribute("src"), /^\/uploads\/reporter1_avatar\.webp/);
          const reportedAvatar = dialog.locator('[href="/user/reported1"] img.avatar-img');
          await reportedAvatar.waitFor();
          assert.match(await reportedAvatar.getAttribute("src"), /^\/uploads\/reported1_avatar\.webp/);
          if (screenshots) {
            await page.waitForTimeout(300);
            await dialog.screenshot({ path: path.join(screenshots, `report-modal-${palette}-${width}.png`) });
          }
          await dialog.getByRole("button", { name: "Close" }).click();
          await page.goBack();
          await page.waitForURL((url) => url.pathname === "/policy/moderation/reports");
          assert.equal(await page.getByText("Report #report-1234567890", { exact: true }).count(), 0);
          await page.getByRole("link", { name: /Open report report-1234567890/i }).waitFor();
          await page.goForward();
          await page.waitForURL("**/policy/moderation/reports/report-1234567890");
          await page.getByText("Report #report-1234567890", { exact: true }).waitFor();
          await page.getByRole("button", { name: /Back to Reports/ }).click();
          await page.getByRole("link", { name: /Open report report-1234567890/i }).waitFor();

          await page.evaluate(() => { window.__reportsFixture.deferReportId = "report-1234567890"; });
          await page.getByRole("link", { name: /Open report report-1234567890/i }).click();
          await page.waitForFunction(() => Boolean(window.__reportsFixture.releaseReport));
          await page.goBack();
          await page.getByRole("link", { name: /Open report report-2:/i }).click();
          await page.getByText("Report #report-2", { exact: true }).waitFor();
          const wasAborted = await page.evaluate(async () => {
            const aborted = window.__reportsFixture.releaseReport();
            await new Promise(requestAnimationFrame);
            return aborted;
          });
          assert.equal(wasAborted, true);
          assert.equal(await page.getByText("Report #report-2", { exact: true }).isVisible(), true);
          await page.getByRole("button", { name: /Back to Reports/ }).click();

          await page.getByRole("link", { name: /Open report report-1234567890/i }).click();
          await page.getByRole("button", { name: "Complete Report", exact: true }).click();
          const completeDialog = page.getByRole("dialog", { name: "Complete Report" });
          await completeDialog.getByRole("combobox").first().click();
          await page.getByRole("option", { name: "Dismiss Report (No Violation)" }).click();
          await completeDialog.getByRole("textbox", { name: "Decision Summary" }).fill("Fixture decision");
          await completeDialog.getByRole("button", { name: "Complete Report" }).click();
          await completeDialog.waitFor({ state: "hidden" });
          await historyCard.getByRole("link", { name: "Staff", exact: true }).waitFor();
          assert.equal(await historyCard.getByRole("link", { name: "LongStaffMemberName", exact: true }).count(), 2);
          await page.getByRole("button", { name: "Reopen Report", exact: true }).waitFor();
          await page.getByRole("button", { name: /Back to Reports/ }).click();

          await page.getByRole("combobox", { name: "Status" }).click();
          await page.getByRole("option", { name: "Complete", exact: true }).click();
          await page.getByText("No reports found", { exact: true }).waitFor();
          assert.equal(await page.locator("[data-report-id]").count(), 0);
        } else {
          assert.equal(await page.getByRole("table").count(), 1);
          assert.equal(await page.getByText("ReportedPlayerLongName", { exact: true }).isVisible(), true);
        }
      }
      assert.deepEqual(errors, []);
      console.log(`PASS ${baseline ? "baseline capture" : "reports"} ${palette} ${width}`);
      await page.close();
    }

    const noPermsPage = await browser.newPage({ viewport: { width: 390, height: 900 } });
    await noPermsPage.goto(`http://127.0.0.1:${server.address().port}/rapsheet?perms=none`);
    await noPermsPage.locator(".verdict-item").first().click();
    const noPermsDialog = noPermsPage.getByRole("dialog");
    await noPermsDialog.getByText("Report ID", { exact: true }).waitFor();
    await noPermsDialog.getByText("report-complete-1", { exact: true }).waitFor();
    assert.equal(await noPermsDialog.getByRole("link", { name: "report-complete-1", exact: true }).count(), 0);
    console.log("PASS reports no-permission");
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
