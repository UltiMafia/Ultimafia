import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/setupPreview.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  output: {
    distPath: { root: "/tmp/opencode/setup-preview-sizing/fixture" },
    cleanDistPath: true,
  },
});
