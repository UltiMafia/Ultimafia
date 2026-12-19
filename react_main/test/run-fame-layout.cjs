// Browser regression: the Fame route must stay inside the content column at
// every desktop/phone width and with either sidebar width, and the Hall of Fame
// standings must keep player names readable instead of clipping them locally.
//
//   npx rsbuild build --config rsbuild.fame-layout-test.config.ts
//   PLAYWRIGHT_MODULE=/path/to/playwright node test/run-fame-layout.cjs
//
// Serves the fixture build on loopback, answers /api/hall-of-fame with a fixed
// payload and blocks every other request.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const NAMES = [
  "raya",
  "TheGreatCornholio",
  "dehavilland",
  "DarkB",
  "turtle",
  "Cart",
  "iGONYi",
  "MuffinMan",
  "Aspect8445",
  "KevinDeng",
  "N00b009",
  "nywysy",
];

const USERS = NAMES.map((username, index) => ({
  userId: `user-${index}`,
  username,
  avatar: false,
  vanityUrl: "",
  rank: index + 1,
  trophies: [],
  trophyScore: 0,
  wins: 1000 - index * 20,
  losses: 900 - index * 10,
  totalGames: 1900 - index * 30,
  winRate: 0.53,
  kudos: 10,
  karma: 5,
  fortune: 1000,
  prestige: 1,
  achievementsCount: 2,
  achievementScore: 2,
  scrapbookCount: 1,
  scrapbookCompletion: 2,
  skillRating: 24 - index * 0.25,
  skillMu: 30 - index * 0.25,
  skillSigma: 2.5,
  skillTier: index < 4 ? "Master" : "Platinum",
  skillGamesPlayed: 800 - index * 30,
  privacy: { hideStatistics: false, hideKarma: false },
}));

const PAYLOAD = {
  category: "skillRating",
  metric: "skillRating",
  metricLabel: "Skill Rating",
  total: USERS.length,
  page: 1,
  pages: 1,
  pageSize: 25,
  users: USERS,
  filters: { timeRange: "all", minGames: 50, minRatedGames: 25 },
  sort: {
    sortBy: "skillRating",
    sortDirection: "desc",
    defaultSortBy: "skillRating",
  },
  supportedFilters: {
    timeRanges: ["all"],
    categories: ["skillRating", "loot"],
    minGames: { enabled: true, default: 50 },
    gameMode: { enabled: false },
    setup: { enabled: false },
  },
  supportedSorts: {
    sortKeys: ["username", "skillRating"],
    directions: ["asc", "desc"],
  },
  categoryMeta: { requiresMinGames: false, scrapbookTotal: 416, tieBreakers: [] },
  myRank: null,
};

async function main() {
  assert.ok(process.env.PLAYWRIGHT_MODULE, "Set PLAYWRIGHT_MODULE");
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const directory = path.resolve(
    process.argv[2] || "/tmp/ultimafia-fame-layout-browser",
  );
  const publicDir = path.resolve(__dirname, "../public");
  if (!fs.existsSync(path.join(directory, "index.html")))
    throw new Error("Build the fame layout fixture first.");

  const mime = {
    ".html": "text/html",
    ".js": "application/javascript",
    ".css": "text/css",
    ".png": "image/png",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
  };
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(
      new URL(req.url, "http://localhost").pathname,
    );
    let filename = path.resolve(directory, "." + pathname);
    if (!fs.existsSync(filename) || fs.statSync(filename).isDirectory()) {
      const fromPublic = path.resolve(publicDir, "." + pathname);
      if (
        fromPublic.startsWith(publicDir + path.sep) &&
        fs.existsSync(fromPublic) &&
        !fs.statSync(fromPublic).isDirectory()
      ) {
        filename = fromPublic;
      } else if (path.extname(pathname)) {
        res.writeHead(404);
        return res.end();
      } else filename = path.join(directory, "index.html");
    } else if (!filename.startsWith(directory + path.sep)) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, {
      "Content-Type":
        mime[path.extname(filename)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    fs.createReadStream(filename).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;

  let passed = 0;
  let failed = 0;
  const check = (ok, name, detail) => {
    if (ok) passed++;
    else failed++;
    console.log(
      `${ok ? "ok" : "not ok"} - ${name}${detail ? `: ${detail}` : ""}`,
    );
  };

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROMIUM_PATH
        ? { executablePath: process.env.CHROMIUM_PATH }
        : {}),
    });
    const cases = [
      { width: 1440, sidebar: "expanded", leftPad: 240 },
      { width: 1000, sidebar: "collapsed", leftPad: 64 },
      { width: 900, sidebar: "expanded", leftPad: 240 },
      { width: 390, sidebar: "default", leftPad: 0 },
      { width: 320, sidebar: "default", leftPad: 0 },
    ];
    for (const { width, sidebar, leftPad } of cases) {
      const page = await browser.newPage({ viewport: { width, height: 844 } });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      await page.route("**/*", (route) => {
        const requestUrl = new URL(route.request().url());
        if (requestUrl.pathname === "/api/hall-of-fame") {
          return route.fulfill({
            contentType: "application/json",
            body: JSON.stringify(PAYLOAD),
          });
        }
        return requestUrl.origin === new URL(url).origin ||
          requestUrl.protocol === "data:"
          ? route.continue()
          : route.abort();
      });
      await page.goto(`${url}/fame/hall-of-fame?sidebar=${sidebar}`);
      await page.waitForFunction(() => window.__fameLayoutReady);
      await page.waitForSelector(".name-with-avatar .user-name-text");

      const layout = await page.evaluate(() => {
        const card = document.querySelector(".inner-container .MuiCard-root");
        const cardRect = card.getBoundingClientRect();
        const names = [...document.querySelectorAll(".name-with-avatar")].map(
          (el) => {
            const text = el.querySelector(".user-name-text");
            const range = document.createRange();
            range.selectNodeContents(text);
            const textRect = range.getBoundingClientRect();
            const cellRect = el.parentElement.getBoundingClientRect();
            return {
              name: text.textContent,
              textLeft: textRect.left,
              textRight: textRect.right,
              cellLeft: cellRect.left,
              cellRight: cellRect.right,
            };
          },
        );
        return {
          viewport: document.documentElement.clientWidth,
          documentScrollWidth: document.documentElement.scrollWidth,
          cardLeft: cardRect.left,
          cardRight: cardRect.right,
          names,
        };
      });

      const label = `${width}px ${sidebar} sidebar`;
      check(
        layout.documentScrollWidth <= layout.viewport,
        `${label}: no horizontal page overflow`,
        `${layout.documentScrollWidth} <= ${layout.viewport}`,
      );
      check(
        layout.cardLeft >= leftPad - 0.5,
        `${label}: Fame card clears the sidebar`,
        `${layout.cardLeft} >= ${leftPad}`,
      );
      check(
        layout.cardRight <= layout.viewport + 0.5,
        `${label}: Fame card stays in the viewport`,
        `${layout.cardRight} <= ${layout.viewport}`,
      );
      check(
        layout.names.length === USERS.length,
        `${label}: every standings name renders`,
        `${layout.names.length}/${USERS.length}`,
      );
      const clipped = layout.names.filter(
        (item) =>
          item.textLeft < item.cellLeft - 0.5 ||
          item.textRight > item.cellRight + 0.5,
      );
      check(
        clipped.length === 0,
        `${label}: standings names are not clipped`,
        clipped
          .map(
            (item) =>
              `${item.name} [${Math.round(item.textLeft)}..${Math.round(item.textRight)}] in [${Math.round(item.cellLeft)}..${Math.round(item.cellRight)}]`,
          )
          .join("; "),
      );
      check(
        errors.length === 0,
        `${label}: no page errors`,
        errors.join("; "),
      );
      await page.close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
