import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    target: 'es2020',
    rollupOptions: {
      output: {
        manualChunks: {
          pdfjs: ['pdfjs-dist'],
          pdflib: ['pdf-lib'],
          jspdf: ['jspdf', 'jspdf-autotable'],
          jszip: ['jszip']
        }
      }
    }
  }
});
