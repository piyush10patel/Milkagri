import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { visualizer } from 'rollup-plugin-visualizer';
import path from 'path';

const enablePwa = process.env.ENABLE_PWA === 'true';
const analyzeBundle = process.env.ANALYZE_BUNDLE === 'true';

export default defineConfig({
  define: {
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [
    react(),
    // Opt-in only (ANALYZE_BUNDLE=true npm run build:client) — produces a
    // real gzip-size treemap for periodic audits without slowing down or
    // changing the output of every normal build.
    ...(analyzeBundle
      ? [visualizer({ filename: 'dist/client/stats.html', gzipSize: true, open: false })]
      : []),
    ...(enablePwa
      ? [VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Milk Delivery Platform',
        short_name: 'MilkDelivery',
        description: 'Milk delivery and collection management platform',
        theme_color: '#2563eb',
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'portrait',
        scope: '/',
        start_url: '/',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: {
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        globPatterns: ['**/*.{js,css,ico,png,svg,woff2}'],
        // OCR pack assets (worker/core/traineddata) are multi-megabyte and
        // must only be fetched when the user taps "Download Offline OCR
        // Pack" — excluding them here keeps them out of the eager
        // app-shell precache that installs on every visit.
        globIgnores: ['ocr/**'],
        importScripts: ['/push-sw.js'],
        runtimeCaching: [
          {
            // Narrow, deliberate exception to the NetworkOnly rule below —
            // must be registered first, since Workbox uses the first
            // matching route and this pattern is a subset of the next
            // rule's. The village/farmer roster is read-only, low-
            // sensitivity reference data that's re-fetched on every
            // village-page visit; StaleWhileRevalidate means a repeat visit
            // paints instantly from cache while a fresh copy loads behind
            // it. Every other /api/ route (billing, payments, customers)
            // stays on NetworkOnly exactly as it was.
            urlPattern: /\/api\/(v1\/)?milk-collections\/villages(\?|$)/,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'roster-cache',
              expiration: { maxEntries: 10, maxAgeSeconds: 300 },
            },
          },
          {
            // API responses carry session-authenticated data (customers,
            // billing, invoices, etc.) — never persist them in Cache
            // Storage, which survives logout and isn't gated by the
            // session cookie. NetworkOnly still serves the request, it
            // just never writes the response to a cache.
            urlPattern: /^https?:\/\/.*\/api\//,
            handler: 'NetworkOnly',
          },
          {
            // Downloaded on demand via the "Download Offline OCR Pack"
            // button (src/client/lib/slips/ocrService.ts). Once fetched,
            // CacheFirst serves every later request — including fully
            // offline recognition — straight from Cache Storage.
            urlPattern: /\/ocr\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'ocr-pack-cache',
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    })]
      : []),
  ],
  root: path.resolve(__dirname),
  build: {
    outDir: path.resolve(__dirname, '../../dist/client'),
    emptyOutDir: true,
    reportCompressedSize: false,
    sourcemap: false,
    rollupOptions: {
      output: {
        // Without this, Rollup's automatic chunking splits widely-shared
        // modules (lucide-react icons especially) into many separate
        // sub-2KB files — each lazy route then has to fetch several tiny
        // chunks before it can render, and each one is its own round trip
        // on a high-latency mobile connection. Consolidating them into one
        // named vendor chunk means it's fetched and cached once.
        manualChunks: {
          'vendor-icons': ['lucide-react'],
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname),
    },
  },
});
