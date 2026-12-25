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

test("navigation entries have unique ids, paths and icons", () => {
  const links = SITE_NAVIGATION.flatMap((section) => section.links);
  assert.equal(new Set(links.map((link) => link.id)).size, links.length);
  assert.equal(new Set(links.map((link) => link.path)).size, links.length);
  assert.equal(new Set(links.map((link) => link.icon)).size, links.length);
  const icons = read("../src/components/ui/hackernoon/icons.css");
  for (const link of links) {
    assert.ok(link.label, `${link.id} should have a label`);
    assert.ok(link.icon, `${link.id} should have an icon`);
    assert.ok(icons.includes(`--um-icon-${link.icon}:`), `${link.id} should have an SVG mask`);
    assert.match(link.path, /^\//, `${link.id} should have an absolute path`);
  }
});

test("glossary is shared by both breakpoints under a working route", () => {
  const links = SITE_NAVIGATION.flatMap((section) => section.links);
  assert.equal(siteLink("glossary").label, "Glossary");
  assert.equal(siteLink("glossary").path, "/learn/glossary");
  assert.equal(
    links.some((link) => /^\/learn\/(terminology|glossary)$/.test(link.path)),
    true
  );
  assert.equal(links.some((link) => link.path === "/learn/terminology"), false);
  assert.match(read("../src/pages/Learn/Learn.jsx"), /path="terminology"[^>]*element=\{<Navigate to="glossary"/);
});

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

test("navigation labels use title case", () => {
  const smallWords = new Set(["a", "an", "and", "of", "the"]);
  for (const { id, label, shortLabel } of SITE_NAVIGATION.flatMap((section) => section.links)) {
    const words = [label, ...(shortLabel ? [shortLabel] : [])].flatMap((text) => text.split(" "));
    words.forEach((word, index) => {
      assert.ok(word, `${id} has no empty words`);
      if (index > 0 && smallWords.has(word.toLowerCase())) {
        assert.equal(word, word.toLowerCase(), `${id} keeps minor words lowercase`);
      } else {
        assert.equal(word[0], word[0].toUpperCase(), `${id} capitalizes “${word}”`);
      }
    });
  }
});

test("bottom navigation destinations come from the shared links", () => {
  const mobileNav = read("../src/components/MobileNav.jsx");
  for (const id of ["games", "host", "forums"]) {
    assert.match(mobileNav, new RegExp(`siteLink\\(\\"${id}\\"\\)`));
  }
  assert.equal(siteLink("games").label, "Games");
  assert.equal(siteLink("host").label, "Host a Game");
  assert.equal(siteLink("host").shortLabel, "Host");
  assert.equal(siteLink("forums").label, "Forums");
});
