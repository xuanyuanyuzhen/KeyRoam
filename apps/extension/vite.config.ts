import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    rollupOptions: {
      input: { index: resolve(import.meta.dirname, 'index.html'), popup: resolve(import.meta.dirname, 'popup.html'), background: resolve(import.meta.dirname, 'src/background.ts'), content: resolve(import.meta.dirname, 'src/content.ts') },
      output: { entryFileNames: chunk => ['background', 'content'].includes(chunk.name) ? '[name].js' : 'assets/[name]-[hash].js' },
    },
  },
});
