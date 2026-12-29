import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

// Browser regression and screenshot fixture for setup suggestions
// (test/setupSuggestion.browser.jsx). Test-only entry; never ships.
export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/setupSuggestion.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: { title: "Setup suggestion regression" },
  output: {
    distPath: { root: "/tmp/ultimafia-setup-suggestion-browser" },
    cleanDistPath: true,
  },
});
