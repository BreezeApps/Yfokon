import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path"

const host = process.env.TAURI_DEV_HOST;

/** The web version has no Tauri: stop the build rather than fail in the browser. */
const refuseTauri: Plugin = {
  name: "refuse-tauri",
  enforce: "pre",
  resolveId(id, importer) {
    if (id.startsWith("@tauri-apps/") || /platform\/tauri\//.test(id)) {
      this.error(`${importer} imports ${id}, which does not exist on the web`);
    }
  },
};

// https://vitejs.dev/config/
// "--mode web" builds the version for browsers, served by server/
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

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    // The web version talks to a server started with PUBLIC_URL=http://localhost:5173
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
      // 3. tell vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
