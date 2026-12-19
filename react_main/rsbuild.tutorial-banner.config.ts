import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

// Browser regression for click to reply and reply rows
// (test/chatReply.browser.jsx). Production build of a test-only entry; it
// never ships with the application. Icons are rendered by the shared pixel-icon styles.
export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/tutorialBanner.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: {
    title: "Tutorial prompt banner",
  },
  output: {
    distPath: { root: process.env.TUTORIAL_BANNER_DIST || "/tmp/ultimafia-tutorial-banner" },
    cleanDistPath: true,
  },
});
