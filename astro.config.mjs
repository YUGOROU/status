// @ts-check
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://status.yugoito.dev",
  markdown: {
    shikiConfig: { theme: "github-light" },
  },
});
