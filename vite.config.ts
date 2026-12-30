import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const workspace = dirname(fileURLToPath(import.meta.url));

function copyOrtWasm(): Plugin {
  return {
    name: "copy-ort-wasm",
    buildStart() {
      const srcDir = resolve(workspace, "node_modules", "onnxruntime-web", "dist");
      const outDir = resolve(workspace, "public", "ort");
      const files = ["ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.mjs"];
      mkdirSync(outDir, { recursive: true });
      for (const file of files) {
        const src = join(srcDir, file);
        const dst = join(outDir, file);
        if (!existsSync(src)) continue;
        if (existsSync(dst) && statSync(dst).size === statSync(src).size) continue;
        copyFileSync(src, dst);
      }
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [tailwindcss(), viteReact(), copyOrtWasm()],
  resolve: {
    alias: { "@": resolve(workspace, "src") },
  },
});
