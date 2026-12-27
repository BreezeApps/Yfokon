import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path"

const host = process.env.TAURI_DEV_HOST;

const refuseTauri: Plugin = {
  name: "refuse-tauri",
  enforce: "pre",
  resolveId(id, importer) {
    if (id.startsWith("@tauri-apps/") || /platform\/tauri\//.test(id)) {
      this.error(`${importer} imports ${id}, which does not exist on the web`);
    }
  },
};

export default defineConfig(async ({ mode }) => ({
  plugins: [
    react(),
    tailwindcss(),
    ...(mode === "web" ? [refuseTauri] : []),
  ],

  build: { outDir: mode === "web" ? "dist-web" : "dist" },

  resolve: {
    alias: {
      "@platform": path.resolve(__dirname, mode === "web" ? "./src/platform/web" : "./src/platform/tauri"),
      "@": path.resolve(__dirname, "./src"),
    },
  },

  clearScreen: false,
  server: {
    proxy: mode === "web"
      ? Object.fromEntries(["/api", "/auth", "/link"].map((path) => [path, "http://localhost:8080"]))
      : undefined,
    port: 5173,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
}));
