import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

// Browser regression for graveyard dead-message quote icon color
// (test/graveyardQuoteIcon.browser.jsx).
export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/graveyardQuoteIcon.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: { title: "Graveyard quote icon regression" },
  output: {
    distPath: { root: "/tmp/ultimafia-graveyard-quote-icon-browser" },
    cleanDistPath: true,
  },
});
