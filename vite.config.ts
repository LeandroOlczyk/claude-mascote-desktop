/// <reference types="vitest/config" />
import { defineConfig } from "vite";

// As skins não passam pelo Vite: o Rust as lê (skins.rs) e entrega pelo comando load_skin.
export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "es2022",
    outDir: "dist",
    emptyOutDir: true,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
