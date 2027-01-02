import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

// Browser regression + screenshot fixture for provisional skill ratings
// (test/provisionalRating.browser.jsx).
export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/provisionalRating.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: { title: "Provisional rating regression" },
  output: {
    distPath: { root: "/tmp/ultimafia-provisional-rating" },
    cleanDistPath: true,
  },
});
