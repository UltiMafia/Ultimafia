import assert from "node:assert/strict";
import { test } from "node:test";
import { getIconFilter } from "../src/utilsFolder/iconFilter.js";

const filters = [
  "highContrast",
  "sepia",
  "inverted",
  "grayscale",
  "colorful",
  "elevated",
  "upsideDown",
  "hallucination",
  "green",
  "chromaticAberration",
  "vaporwave",
];

test("icon filters never target pixel utility icons", () => {
  for (const filterName of filters) {
    const styles = getIconFilter(filterName);
    const selectors = Object.keys(styles).filter(
      (key) => key !== "#root" && key !== "#root:before"
    );
    assert.ok(selectors.length > 0, `${filterName} should return selectors`);

    for (const selector of selectors) {
      assert.doesNotMatch(
        selector,
        /(?:^|,)\s*\.fas(?:\b|$)/,
        `${filterName} must not filter .fas pixel icons`
      );
      assert.equal(
        selector.includes(".closed-role-count"),
        false,
        `${filterName} must not filter wrappers that contain pixel icons`
      );
    }
  }
});
