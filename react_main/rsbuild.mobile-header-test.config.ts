import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

// Browser regression for the phone header row (test/mobileHeader.browser.jsx).
export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/mobileHeader.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: {
    title: "Mobile header regression",
  },
  output: {
    distPath: { root: "/tmp/ultimafia-mobile-header-browser" },
    cleanDistPath: true,
  },
});
