import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        background: resolve(__dirname, 'src/background/index.ts'),
        content: resolve(__dirname, 'src/content/index.ts'),
        injector: resolve(__dirname, 'src/content/injector.ts'),
        popup: resolve(__dirname, 'src/popup/index.ts'),
      },
      output: {
        entryFileNames: '[name].js',
        format: 'es',
        // Force ALL shared code into each entry — no separate chunks
        manualChunks: {},
        inlineDynamicImports: false,
      },
      // Treeshake to inline
      treeshake: {
        moduleSideEffects: true,
      },
    },
    sourcemap: false,
    minify: false,
    target: 'chrome120',
    // Ensure no CSS extraction to separate file
    cssCodeSplit: false,
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
});
