import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

// Browser regression for shared avatar profile shapes
// (test/avatarShape.browser.jsx).
export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/avatarShape.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: { title: "Avatar shape regression" },
  output: {
    distPath: { root: "/tmp/ultimafia-avatar-shape-browser" },
    cleanDistPath: true,
  },
});
