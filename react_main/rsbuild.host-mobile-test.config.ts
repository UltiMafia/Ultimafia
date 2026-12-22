import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

// Browser regression for the phone hosting page (test/hostMobile.browser.jsx).
export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: "./test/hostMobile.browser.jsx" },
    tsconfigPath: "./jsconfig.json",
  },
  html: {
    title: "Host mobile layout regression",
  },
  output: {
    distPath: { root: "/tmp/ultimafia-host-mobile-browser" },
    cleanDistPath: true,
  },
});
