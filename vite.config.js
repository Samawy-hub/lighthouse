import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { contentSecurityPolicy } from './config/build.js';

const isTest = process.env.VITEST;

/**
 * Build-only: inject the Content Security Policy meta tag.
 * The dev server stays without CSP because Vite injects inline scripts there.
 */
function lighthouseHtml() {
  return {
    name: 'lighthouse-html',
    apply: 'build',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: contentSecurityPolicy() },
          injectTo: 'head-prepend',
        },
      ];
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  base: '/',
  build: {
    // Keep font subsets as separate files so font-src 'self' never blocks inlined data: fonts.
    assetsInlineLimit: 0,
  },
  plugins: [
    react(),
    !isTest && lighthouseHtml(),
    !isTest &&
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'favicon.ico',
          'favicon-32x32.png',
          'favicon-16x16.png',
          'apple-touch-icon.png',
          'icon-192x192.png',
          'icon-512x512.png',
        ],
        manifest: {
          name: 'Lighthouse Dashboard',
          short_name: 'Lighthouse',
          description: 'Real-time team monitoring dashboard for book digitization teams',
          theme_color: '#0b0b0c',
          background_color: '#0b0b0c',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          orientation: 'portrait-primary',
          icons: [
            {
              src: 'icon-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'icon-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'icon-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
            {
              src: 'apple-touch-icon.png',
              sizes: '180x180',
              type: 'image/png',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api/, /^\/cdn-cgi/],
        },
      }),
  ].filter(Boolean),
  server: {
    proxy: {
      '/api': 'http://localhost:8787',
    },
  },
  resolve: {
    alias: {
      '@': '/src',
    },
  },
  test: {
    include: [
      'src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
      'config/**/*.test.js',
    ],
    exclude: ['tests/**', 'node_modules/**'],
    globals: true,
    // Business logic runs on Cairo time; pin it so tests pass on any machine.
    env: { TZ: 'Africa/Cairo' },
    setupFiles: ['./src/test/setupTimezone.js'],
    // TZ changes only take effect in a child process, not in a worker thread.
    pool: 'forks',
  },
});
