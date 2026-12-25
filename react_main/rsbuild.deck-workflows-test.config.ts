import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [pluginReact()],
  source: { entry: { index: "./test/deckWorkflows.browser.jsx" }, tsconfigPath: "./jsconfig.json" },
  output: {
    distPath: { root: process.env.DECK_FIXTURE_OUT || "/tmp/opencode/um-ui/decks" },
    cleanDistPath: true,
    copy: [],
  },
  server: { publicDir: { copyOnBuild: false } },
  tools: { rspack: { resolve: { modules: [path.resolve("./src"), "node_modules"] } } },
});
