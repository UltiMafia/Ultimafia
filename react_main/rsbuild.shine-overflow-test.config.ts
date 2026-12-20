import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/shineOverflow.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: {
    title: "Profile and competitive shine overflow regression",
  },
  output: {
    distPath: { root: "/tmp/opencode/shine-overflow-browser" },
    cleanDistPath: true,
    copy: [],
  },
  server: { publicDir: { copyOnBuild: false } },
  tools: {
    rspack: { resolve: { modules: [path.resolve("./src"), "node_modules"] } },
  },
});
