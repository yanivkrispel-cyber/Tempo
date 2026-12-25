/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Static build only (ADR-0009, ADR-0024). Port 5173 matches ADMIN_APP_URL's
// default in the API, so local staff and admin invitation links open this app.
export default defineConfig({
  plugins: [react()],
  // For the first page's budget (tools/scripts/bundle-budget.mjs), which deletes it after reading.
  // Fonts stay files (board #686 W-2): a font inlined as data: would need `font-src data:` in the CSP.
  build: { manifest: true, assetsInlineLimit: (file) => (file.endsWith(".woff2") ? false : undefined) },
  // For error reports (#746 K3): GitHub sets it in the deploy.
  define: { __APP_VERSION__: JSON.stringify(process.env.GITHUB_SHA?.slice(0, 12) || "dev") },
  server: { port: 5173, strictPort: true },
  preview: { port: 5173, strictPort: true },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    css: false,
  },
});
