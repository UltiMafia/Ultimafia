import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/rolePopoverColor.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: {
    title: "Role popover icon color regression",
  },
  output: {
    distPath: { root: "/tmp/opencode/role-popover-color-browser" },
    cleanDistPath: true,
    copy: [],
  },
  server: { publicDir: { copyOnBuild: false } },
  tools: {
    rspack: { resolve: { modules: [path.resolve("./src"), "node_modules"] } },
  },
});
