import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  SITE_NAVIGATION,
  canSeeSiteLink,
  siteLink,
  visibleSiteLinks,
  visibleSiteNavigation,
} from "../src/lib/siteNavigation.js";

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

function routePaths(file) {
  const source = read(file);
  return [...source.matchAll(/<Route\b[^>]*\bpath="([^"]+)"/g)].map(
    (match) => match[1]
  );
}

test("access rules hide member and owner entries", () => {
  const host = siteLink("host");
  const createSetup = siteLink("create-setup");
  const invoices = siteLink("invoices");
  const games = siteLink("games");

  assert.equal(canSeeSiteLink(games, null), true);
  assert.equal(canSeeSiteLink(host, { loggedIn: false }), true);
  assert.equal(canSeeSiteLink(createSetup, { loggedIn: false }), false);
  assert.equal(canSeeSiteLink(host, { loggedIn: true, groups: [] }), true);
  assert.equal(canSeeSiteLink(invoices, { loggedIn: true, groups: [] }), false);
  assert.equal(
    canSeeSiteLink(invoices, { loggedIn: true, groups: [{ name: "Owner" }] }),
    true
  );
  assert.deepEqual(
    visibleSiteLinks([games, host, createSetup, invoices], { loggedIn: false }).map((l) => l.id),
    ["games", "host"]
  );
  assert.deepEqual(
    visibleSiteNavigation({ loggedIn: false }).flatMap((s) => s.links),
    SITE_NAVIGATION.flatMap((s) => s.links).filter(
      (link) => (link.access !== "member" && link.access !== "owner") || link.id === "host"
    )
  );
});

test("every shared navigation path resolves inside its section router", () => {
  const sectionRoutes = {
    play: routePaths("../src/pages/Play/Play.jsx"),
    community: routePaths("../src/pages/Community/Community.jsx"),
    fame: routePaths("../src/pages/Fame/Fame.jsx"),
    learn: routePaths("../src/pages/Learn/Learn.jsx"),
    policy: routePaths("../src/pages/Policy/Policy.jsx"),
    activity: ["metrics"],
  };

  for (const link of SITE_NAVIGATION.flatMap((section) => section.links)) {
    const [, section, ...rest] = link.path.split("/");
    const relative = rest.join("/");
    const routes = sectionRoutes[section];
    assert.ok(routes, `${link.path} has a known section router`);

    const expected = relative || "/";
    const exists = routes.some(
      (route) =>
        route === expected ||
        route.replace(/\/\*$/, "") === relative
    );
    assert.ok(exists, `${link.path} matches a route in ${section}`);
  }
});
