/// <reference types="vitest/config" />
import { defineConfig } from "vite";

// A pasta skins/ é servida na raiz: /claude/skin.json, /claude/sheet.png...
// Na Fase 2 as skins passam a vir de %APPDATA%\ClaudePet\skins (skins.rs).
export default defineConfig({
  publicDir: "skins",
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
