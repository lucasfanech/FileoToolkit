// @ts-check
import { defineConfig } from "astro/config";
import preact from "@astrojs/preact";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { LANGS } from "../packages/i18n/src/index.ts";

const locales = Object.fromEntries(LANGS.map((l) => [l.code, l.bcp47]));

export default defineConfig({
  site: process.env.PUBLIC_SITE_URL ?? "https://fileo.alpinecode.tech",
  trailingSlash: "always",
  output: "static",
  build: { format: "directory" },
  integrations: [
    preact(),
    sitemap({ i18n: { defaultLocale: "en", locales } }),
  ],
  vite: {
    plugins: [tailwindcss()],
    optimizeDeps: { exclude: ["@ffmpeg/ffmpeg", "@ffmpeg/util", "@jsquash/avif", "libarchive.js"] },
    worker: { format: "es" },
  },
});
