import assert from "node:assert/strict";
import { test } from "node:test";

import {
  SITE_NAVIGATION,
  canSeeSiteLink,
  siteLink,
  visibleSiteLinks,
  visibleSiteNavigation,
} from "../src/lib/siteNavigation.js";

test("navigation entries have unique ids, paths and icons", () => {
  const links = SITE_NAVIGATION.flatMap((section) => section.links);
  assert.equal(new Set(links.map((link) => link.id)).size, links.length);
  assert.equal(new Set(links.map((link) => link.path)).size, links.length);
  assert.equal(new Set(links.map((link) => link.icon)).size, links.length);
  for (const link of links) {
    assert.ok(link.label, `${link.id} should have a label`);
    assert.ok(link.icon, `${link.id} should have an icon`);
    assert.match(link.path, /^\//, `${link.id} should have an absolute path`);
  }
});

test("glossary is shared by both breakpoints", () => {
  const links = SITE_NAVIGATION.flatMap((section) => section.links);
  assert.equal(siteLink("glossary").label, "Glossary");
  assert.equal(siteLink("glossary").path, "/learn/glossary");
  assert.equal(
    links.some((link) => /^\/learn\/(terminology|glossary)$/.test(link.path)),
    true
  );
  assert.equal(links.some((link) => link.path === "/learn/terminology"), false);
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

test("shared link labels are defined for the mobile bar", () => {
  assert.equal(siteLink("games").label, "Games");
  assert.equal(siteLink("host").label, "Host a Game");
  assert.equal(siteLink("host").shortLabel, "Host");
  assert.equal(siteLink("forums").label, "Forums");
});
