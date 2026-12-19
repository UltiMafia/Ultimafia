import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/stateSwitcher.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: {
    title: "Mobile state switcher experiment — fixture",
  },
  output: { distPath: { root: "build-chat-perf" }, dataUriLimit: { image: 0 } },
});
