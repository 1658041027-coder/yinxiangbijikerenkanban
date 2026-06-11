import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  base: './',
  cacheDir: 'vite-cache',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api/epub': {
        target: 'http://127.0.0.1:8765',
        changeOrigin: true,
      },
    },
  },
  optimizeDeps: {
    include: ['pdfjs-dist'],
  },
  build: {
    outDir: 'dist',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('@tiptap') || id.includes('prosemirror')) return 'vendor-editor';
          if (id.includes('@fortune-sheet') || id.includes('luckyexcel')) return 'vendor-sheet';
          if (id.includes('/xlsx/')) return 'vendor-xlsx';
          if (id.includes('html2pdf') || id.includes('html2canvas') || id.includes('jspdf')) return 'vendor-html2pdf';
          if (id.includes('jszip')) return 'vendor-zip';
          if (id.includes('@lingo-reader') || id.includes('foliate-js') || id.includes('/epubjs/')) return 'vendor-ebook';
          if (id.includes('pdfjs-dist')) return 'vendor-pdf';
          if (id.includes('docx-preview')) return 'vendor-docx';
          if (id.includes('react-dom') || id.includes('/react/')) return 'vendor-react';
        },
      },
    },
  },
});
