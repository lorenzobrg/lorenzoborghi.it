// Bundles the visual editor into cms/static/editor.js (run: npm run build:editor).
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  logLevel: 'warn',
  publicDir: false,
  build: {
    outDir: fileURLToPath(new URL('../static', import.meta.url)),
    emptyOutDir: false,
    sourcemap: false,
    lib: { entry: fileURLToPath(new URL('./main.js', import.meta.url)), formats: ['es'], fileName: () => 'editor.js' },
  },
});
