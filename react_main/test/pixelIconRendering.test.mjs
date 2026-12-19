import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const iconStylesheets = [
  "../src/components/ui/customPixelIcons.css",
  "../src/components/ui/hackernoon/icons.css",
  "../src/components/ui/utilityArtwork.css",
];

test("pixel icon SVG masks disable anti-aliasing", () => {
  for (const stylesheet of iconStylesheets) {
    const css = readFileSync(new URL(stylesheet, import.meta.url), "utf8");
    const svgs = css.match(/data:image\/svg\+xml,<svg\b[^>]*>/g) || [];
    assert.ok(svgs.length > 0, `${stylesheet} should define SVG icon masks`);
    for (const svg of svgs) {
      assert.match(
        svg,
        /shape-rendering=['"]crispEdges['"]/,
        `${stylesheet} has an SVG mask that will blur at fractional scale`
      );
    }
  }
});
