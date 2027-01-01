import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

// Browser regression for the Profile avatar online indicator
// (test/onlineStatus.browser.jsx).
export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/onlineStatus.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: { title: "Profile online status regression" },
  output: {
    distPath: { root: "/tmp/ultimafia-online-status-browser" },
    cleanDistPath: true,
  },
});
