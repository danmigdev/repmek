import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { readFileSync } from 'node:fs';
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
export default defineConfig({
  root: 'app', plugins: [svelte()], clearScreen: false,
  define: { __APP_VERSION__: JSON.stringify(version) },
  server: { port: 1420, strictPort: true },
  preview: { port: 1421, strictPort: true },
  build: { outDir: '../dist', emptyOutDir: true, target: ['es2022', 'safari15'] },
});
