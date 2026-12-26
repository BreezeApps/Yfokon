import path from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@platform": path.resolve(__dirname, "./src/platform/tauri"), "@": path.resolve(__dirname, "./src") } },
  test: { include: ["src/**/*.test.{ts,tsx}"] },
});
