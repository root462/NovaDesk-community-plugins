import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';

// 目标工程是 ESM，Vite 配置中的 __dirname 需要显式还原。
const currentDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  // 产物由 web/index.html 以相对路径加载，避免依赖服务端根路径。
  base: './',
  build: {
    outDir: path.resolve(currentDir, '..', 'web', 'react-dist'),
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(currentDir, 'src', 'main.tsx'),
      output: {
        entryFileNames: 'index.js',
        assetFileNames: 'index[extname]',
        chunkFileNames: '[name].js',
      },
    },
    // Inline all assets to avoid CSP issues in VSCode webview
    assetsInlineLimit: 100_000,
    cssCodeSplit: false,
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
});
