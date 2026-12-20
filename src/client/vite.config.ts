import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'path';

const enablePwa = process.env.ENABLE_PWA === 'true';

export default defineConfig({
  define: {
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [
    react(),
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
