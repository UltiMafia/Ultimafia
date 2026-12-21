import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

// Browser regression for signed-in /user redirecting to the own profile
// (test/profileOwnRoute.browser.jsx).
export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/profileOwnRoute.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: { title: "Own profile route regression" },
  output: {
    distPath: { root: "/tmp/ultimafia-profile-own-route-browser" },
    cleanDistPath: true,
  },
});
