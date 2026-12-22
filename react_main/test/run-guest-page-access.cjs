// Browser regression for guest access to public setup and role pages and the
// explicit status screens on account-only pages.
//
//   npx rsbuild build --config rsbuild.guest-page-access-test.config.ts
//   PLAYWRIGHT_MODULE=/path/to/playwright node test/run-guest-page-access.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const setup = {
  id: "guest-setup",
  name: "Guest Setup",
  gameType: "Mafia",
  creator: { id: "creator", name: "Creator", avatar: false },
  closed: false,
  unique: false,
  uniqueWithoutModifier: false,
  useRoleGroups: false,
  roleGroupSizes: [1],
  roles: JSON.stringify([{ Cop: 1, Villager: 2, Mafioso: 1 }]),
  count: null,
  total: 4,
  gameSettings: {},
  startState: "Night",
  gameStartPrompt: "",
  EventsPerNight: 1,
  noDeathLimit: 6,
  ForceMustAct: true,
  GameEndEvent: "Meteor",
  firstTeamSize: 2,
  lastTeamSize: 4,
  numMissions: 5,
  teamFailLimit: 5,
  voteCount: 0,
  upVotes: 0,
  downVotes: 0,
  controversialScore: 0,
  version: 0,
  ranked: false,
  competitive: false,
  description: "A public setup",
  updatedAt: Date.now(),
  vote: 0,
  playedCount: 0,
  setupVersion: { timestamp: Date.now(), played: 0, changelog: null },
  stats: null,
};

async function main() {
  assert.ok(process.env.PLAYWRIGHT_MODULE, "Set PLAYWRIGHT_MODULE");
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const directory = path.resolve(
    process.argv[2] || "/tmp/ultimafia-guest-page-access-browser",
  );
  if (!fs.existsSync(path.join(directory, "index.html")))
    throw new Error("Build the guest page fixture first.");

  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    let filename = path.resolve(directory, "." + pathname);
    if (
      !filename.startsWith(directory + path.sep) ||
      !fs.existsSync(filename) ||
      fs.statSync(filename).isDirectory()
    ) {
      if (path.extname(pathname)) {
        res.writeHead(404);
        return res.end();
      }
      filename = path.join(directory, "index.html");
    }
    const type =
      {
        ".html": "text/html",
        ".js": "application/javascript",
        ".css": "text/css",
        ".png": "image/png",
        ".webp": "image/webp",
        ".woff2": "font/woff2",
        ".ttf": "font/ttf",
      }[path.extname(filename)] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    fs.createReadStream(filename).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;

  let browser;
  let passed = 0;
  let failed = 0;
  const check = (ok, name, detail) => {
    if (ok) passed++;
    else failed++;
    console.log(`${ok ? "ok" : "not ok"} - ${name}${detail ? `: ${detail}` : ""}`);
  };

  try {
    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROMIUM_PATH
        ? { executablePath: process.env.CHROMIUM_PATH }
        : {}),
    });

    async function open(url, routes) {
      const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/*", (route) => {
        const requestUrl = new URL(route.request().url());
        if (requestUrl.hostname !== "127.0.0.1") {
          errors.push("external request " + requestUrl.origin);
          return route.abort();
        }
        const match = routes[requestUrl.pathname];
        if (match) {
          const result = typeof match === "function" ? match(requestUrl) : match;
          return route.fulfill({
            status: result.status || 200,
            contentType: result.contentType || "application/json",
            body:
              result.body ??
              JSON.stringify(result.json ?? {}),
          });
        }
        if (requestUrl.pathname.startsWith("/api/")) {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: requestUrl.pathname === "/api/comment"
              ? JSON.stringify({ comments: [], maxPage: 1, page: 1, locked: false })
              : JSON.stringify([]),
          });
        }
        return route.continue();
      });
      await page.goto(origin + url, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => window.__ready === true);
      return { page, errors };
    }

    const baseRoutes = {
      "/api/setup/guest-setup": { json: setup },
      "/api/setup/missing-setup": { status: 404, contentType: "text/plain", body: "That setup does not exist." },
      "/api/site/contributors/art": { json: [] },
    };

    // Public setup page opens for a guest without redirecting or requiring login.
    {
      const { page, errors } = await open("/learn/setup/guest-setup", baseRoutes);
      await page.getByRole("heading", { name: "Guest Setup" }).waitFor({ timeout: 5000 });
      check(new URL(page.url()).pathname === "/learn/setup/guest-setup", "guest setup page stays on setup URL");
      check(await page.getByText("A public setup").isVisible(), "guest setup page shows its description");
      check((await page.getByRole("button", { name: "Host" }).count()) === 0, "guest setup page hides host action");
      check(errors.length === 0, "guest setup page has no page errors", errors.join("; "));
      await page.close();
    }

    // Missing setup has a clear not-found state, not a redirect or unhandled error.
    {
      const { page, errors } = await open("/learn/setup/missing-setup", baseRoutes);
      await page.getByText("Setup not found").waitFor({ timeout: 5000 });
      check(new URL(page.url()).pathname === "/learn/setup/missing-setup", "missing setup stays on its URL");
      check(await page.getByRole("link", { name: "Browse games" }).isVisible(), "missing setup offers a way back");
      check(errors.length === 0, "missing setup has no page errors", errors.join("; "));
      await page.close();
    }

    // Editing a missing setup on the create page also has a clear not-found state.
    {
      const { page, errors } = await open("/play/create?edit=missing-setup", baseRoutes);
      await page.getByText("Setup not found").waitFor({ timeout: 5000 });
      check(await page.locator(".MuiSkeleton-root").count() === 0, "missing setup editor is not left loading");
      check(errors.length === 0, "missing setup editor has no page errors", errors.join("; "));
      await page.close();
    }

    // Public role page opens for a guest and a missing role has a clear state.
    {
      const { page, errors } = await open("/learn/role/Cop", baseRoutes);
      await page.getByRole("heading", { name: "Cop" }).waitFor({ timeout: 5000 });
      check(new URL(page.url()).pathname === "/learn/role/Cop", "guest role page stays on role URL");
      check(await page.getByText("guilty or innocent").isVisible(), "guest role page shows its description");
      check(errors.length === 0, "guest role page has no page errors", errors.join("; "));
      await page.close();
    }
    {
      const { page, errors } = await open("/learn/role/NotARealRole", baseRoutes);
      await page.getByText("Role not found").waitFor({ timeout: 5000 });
      check(new URL(page.url()).pathname === "/learn/role/NotARealRole", "missing role stays on its URL");
      check(errors.length === 0, "missing role has no page errors", errors.join("; "));
      await page.close();
    }

    // Account-only pages show a sign-in screen instead of redirecting silently.
    {
      const { page, errors } = await open("/activity/metrics", baseRoutes);
      await page.getByText("Log in to view site metrics").waitFor({ timeout: 5000 });
      check(new URL(page.url()).pathname === "/activity/metrics", "guest metrics stays on metrics URL");
      check(errors.length === 0, "guest metrics has no page errors", errors.join("; "));
      await page.close();
    }
    {
      const { page, errors } = await open("/policy/invoices", baseRoutes);
      await page.getByText("Log in to view invoices").waitFor({ timeout: 5000 });
      check(new URL(page.url()).pathname === "/policy/invoices", "guest invoices stays on invoices URL");
      check(errors.length === 0, "guest invoices has no page errors", errors.join("; "));
      await page.close();
    }
    {
      const { page, errors } = await open("/policy/invoices?state=member", baseRoutes);
      await page.getByText("Owner access required").waitFor({ timeout: 5000 });
      check(new URL(page.url()).pathname === "/policy/invoices", "non-owner invoices stays on invoices URL");
      check(errors.length === 0, "non-owner invoices has no page errors", errors.join("; "));
      await page.close();
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }

  console.log(`${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
