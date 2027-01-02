// Browser regression for signed-in /user: Profile mounts with no profile id
// there, so the status-state check must not throw when both the stored state
// and the route id are absent. The page must redirect to /user/<vanity>.
//
//   npx rsbuild build --config rsbuild.profile-own-route-test.config.ts
//   PLAYWRIGHT_MODULE=/path/to/playwright node test/run-profile-own-route.cjs
//
// Uses an isolated Playwright install (PLAYWRIGHT_MODULE; CHROMIUM_PATH is
// optional), serves the build on loopback and answers the profile request with
// a minimal profile for the account so the redirect can settle.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

async function main() {
  assert.ok(process.env.PLAYWRIGHT_MODULE, "Set PLAYWRIGHT_MODULE");
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const directory = path.resolve(
    process.argv[2] || "/tmp/ultimafia-profile-own-route-browser",
  );
  if (!fs.existsSync(path.join(directory, "index.html")))
    throw new Error("Build the own-profile fixture first.");

  const mime = {
    ".html": "text/html",
    ".js": "application/javascript",
    ".css": "text/css",
    ".png": "image/png",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
  };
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
    res.writeHead(200, {
      "Content-Type": mime[path.extname(filename)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    fs.createReadStream(filename).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;

  let passed = 0;
  let failed = 0;
  const check = (ok, name, detail) => {
    if (ok) passed++;
    else failed++;
    console.log(`${ok ? "ok" : "not ok"} - ${name}${detail ? `: ${detail}` : ""}`);
  };

  let browser;
  try {
    const profile = {
      id: "fake-me",
      name: "Fake Me",
      pronouns: "",
      bannerExt: "webp",
      bio: "",
      joined: Date.now() - 86400000,
      lastActive: Date.now(),
      numFriends: 0,
      totalGames: 0,
      setups: [],
      games: [],
      archivedGames: [],
      achievements: [],
      favoriteRoles: [],
      roleIconCredits: [],
      hiddenStamps: [],
      stamps: [],
      trophies: [],
      groups: [],
      kudos: 0,
      karma: 0,
      karmaInfo: { voteCount: 0, vote: 0 },
      points: 0,
      pointsNegative: 0,
      championshipPoints: 0,
      maxFriendsPage: 1,
      maxGamesPage: 1,
      maxSetupsPage: 1,
      totalSetups: 0,
      stats: {
        Mafia: {
          all: {
            totalGames: 0,
            wins: { count: 0, total: 0 },
            abandons: { count: 0, total: 0 },
            bySetup: {},
            byRole: {},
            byAlignment: {},
          },
          unranked: {},
        },
      },
      friendRequests: [],
      love: {},
      currentLove: null,
      isFriendRequested: false,
      isFriend: false,
      pokeStatus: { status: "none" },
      pokesDisabled: false,
      isLove: false,
      isMarried: false,
      status: "online",
      inGame: false,
      family: null,
      stockInfo: null,
      settings: {},
      skillRating: { gamesPlayed: 0, required: 100, provisional: false, tier: null, rank: null },
    };
    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROMIUM_PATH
        ? { executablePath: process.env.CHROMIUM_PATH }
        : {}),
    });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.route("**/*", (route) => {
      const requestUrl = new URL(route.request().url());
      if (requestUrl.pathname === "/api/user/fake-me/profile")
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(profile),
        });
      if (requestUrl.pathname === "/api/user/fake-me/friends")
        return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
      if (requestUrl.pathname === "/api/user/fake-me/rating-history")
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            userId: "fake-me",
            minRatedGames: 100,
            points: [],
            current: null,
          }),
        });
      if (requestUrl.hostname === "127.0.0.1") return route.continue();
      return route.abort();
    });

    await page.goto(`${origin}/user`);
    await page.waitForFunction(() => window.__ready === true);
    await page.waitForURL((url) => url.pathname === "/user/fake-me", { timeout: 5000 });
    check(true, "signed-in /user redirects to own profile");
    await page.getByRole("heading", { name: "Fake Me" }).waitFor({ timeout: 5000 });
    check(true, "own profile renders after redirect");
    check(
      (await page.title()) === "Fake Me's Profile | UltiMafia",
      "own profile sets its page title",
      await page.title(),
    );
    check(errors.length === 0, "no page errors", errors.join("; "));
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
