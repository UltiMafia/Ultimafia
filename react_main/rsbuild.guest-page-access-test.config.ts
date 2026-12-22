import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

// Browser regression for guest access to public Learn pages and restricted
// status screens (test/guestPageAccess.browser.jsx).
export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/guestPageAccess.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: { title: "Guest page access regression" },
  output: {
    distPath: { root: "/tmp/ultimafia-guest-page-access-browser" },
    cleanDistPath: true,
  },
});
