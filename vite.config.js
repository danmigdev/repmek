import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
export default defineConfig({
  root: 'app', plugins: [svelte()], clearScreen: false,
  server: { port: 1420, strictPort: true },
  preview: { port: 1421, strictPort: true },
  build: { outDir: '../dist', emptyOutDir: true, target: ['es2022', 'safari15'] },
});
