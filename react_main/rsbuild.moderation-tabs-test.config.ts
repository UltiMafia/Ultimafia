import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

// Browser regression for the moderation section tabs (test/moderationTabs.browser.jsx).
// Production build of a test-only entry; it never ships with the application.
export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/moderationTabs.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: { title: "Moderation tabs regression" },
  output: {
    distPath: { root: "/tmp/ultimafia-moderation-tabs-browser" },
    cleanDistPath: true,
  },
});
