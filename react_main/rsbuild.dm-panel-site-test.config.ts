import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

// Browser regression for the "Ban Appeals" conversation in the DM window
// (test/dmPanelSite.browser.jsx). Production build of a test-only entry; it
// never ships with the application. Icons are rendered by the shared pixel-icon styles.
export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/dmPanelSite.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: {
    title: "DM panel site conversation regression",
  },
  output: {
    distPath: { root: "/tmp/ultimafia-dm-panel-site-browser" },
    cleanDistPath: true,
  },
});
