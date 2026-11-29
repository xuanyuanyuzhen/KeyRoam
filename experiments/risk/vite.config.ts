import { defineConfig } from 'vite';
import { resolve } from 'node:path';
export default defineConfig({
  base: './', worker: { format: 'es' },
  build: { target: 'es2022', rollupOptions: {
    input: { index: resolve(import.meta.dirname, 'index.html'), background: resolve(import.meta.dirname, 'src/background.ts'), 'probe-content': resolve(import.meta.dirname, 'src/content.ts') },
    output: { entryFileNames: chunk => ['background', 'probe-content'].includes(chunk.name) ? '[name].js' : 'assets/[name]-[hash].js' },
  } },
});
