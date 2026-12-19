import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

// Browser regression for the wide Fame pages and Hall of Fame standings
// (test/fameLayout.browser.jsx).
export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/fameLayout.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: { title: "Fame layout regression" },
  output: {
    distPath: { root: "/tmp/ultimafia-fame-layout-browser" },
    cleanDistPath: true,
  },
});
