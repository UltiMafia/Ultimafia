import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [pluginReact()],
  source: { entry: { index: "./test/reportsMobile.browser.jsx" }, tsconfigPath: "./jsconfig.json" },
  output: { distPath: { root: process.env.REPORTS_FIXTURE_OUT || "/tmp/opencode/reports-mobile/build" }, cleanDistPath: true, copy: [] },
  server: { publicDir: { copyOnBuild: false } },
  tools: { rspack: { resolve: { modules: [path.resolve("./src"), "node_modules"] } } },
});
