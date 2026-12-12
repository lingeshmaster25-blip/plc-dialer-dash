// Static-SPA build for Cloudflare Pages.
// Mirrors vite.config.electron.ts (same client-only SPA: swaps the SSR root for
// the plain SPA root) but serves from an absolute base ("/") and outputs to
// `dist` with `index.cloudflare.html` as the entry (copied to index.html by the
// build script). This is independent of the Lovable/TanStack Start SSR build.
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import tsconfigPaths from "vite-tsconfig-paths";
import { TanStackRouterVite } from "@tanstack/router-plugin/vite";
import path from "path";

const ROOT_SPA = path.resolve(__dirname, "./src/electron/root-spa.tsx");

export default defineConfig({
  plugins: [
    TanStackRouterVite({ target: "react", autoCodeSplitting: true }),
    {
      // Swap the SSR __root route for the SPA root (same trick as the electron build).
      name: "swap-root-route-for-spa",
      enforce: "pre",
      resolveId(source) {
        if (/(^|\/)routes\/__root(\.tsx?)?$/.test(source) &&
            !source.endsWith("__root.spa") &&
            !source.endsWith("__root.spa.tsx")) {
          return ROOT_SPA;
        }
        return null;
      },
    },
    react(),
    tailwindcss(),
    tsconfigPaths(),
  ],
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(__dirname, "index.cloudflare.html"),
    },
  },
  base: "/",
});
