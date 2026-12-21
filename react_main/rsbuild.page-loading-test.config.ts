import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

// Browser regression for loading and skeleton surfaces
// (test/pageLoading.browser.jsx).
export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/pageLoading.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: { title: "Page loading regression" },
  output: {
    distPath: { root: "/tmp/ultimafia-page-loading-browser" },
    cleanDistPath: true,
  },
});
