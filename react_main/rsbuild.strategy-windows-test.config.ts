import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

// Test-only entry, never included in the application build.
export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/strategyWindows.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: {
    title: "Floating strategy windows",
  },
  output: {
    distPath: { root: "/tmp/opencode/ultimafia-strategy-windows-browser" },
    cleanDistPath: true,
  },
});
