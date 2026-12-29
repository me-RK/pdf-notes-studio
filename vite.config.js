import { defineConfig } from 'vite';

// Public address used for link previews. To use a custom domain, change this URL
// (keep the trailing slash) and rebuild. SITE_URL can also be set at build time.
const siteUrl = process.env.SITE_URL || 'https://me-rk.github.io/pdf-notes-studio/';
const SITE_URL = siteUrl.endsWith('/') ? siteUrl : siteUrl + '/';

export default defineConfig({
  plugins: [{
    name: 'site-preview-urls',
    transformIndexHtml: {
      order: 'pre',
      handler(html) { return html.replaceAll('%SITE_URL%', SITE_URL); }
    }
  }],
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
