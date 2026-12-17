import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { normalizeBase, apiOrigin, contentSecurityPolicy, spaFallbackPage } from './config/build.js'

const isTest = process.env.VITEST;

/**
 * Build-only: add the Content Security Policy (A-071) and write the GitHub Pages 404 page for the
 * chosen base path. The dev server stays without CSP because Vite injects inline scripts there.
 */
function lighthouseHtml({ base, env }) {
  return {
    name: 'lighthouse-html',
    apply: 'build',
    configResolved() {
      if (String(env.VITE_API_MODE || '').toLowerCase() === 'proxy' && !apiOrigin(env)) {
        throw new Error('VITE_API_MODE=proxy needs VITE_API_URL with an https address (see docs/DEPLOY.md)')
      }
    },
    transformIndexHtml() {
      return [{
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: contentSecurityPolicy(env) },
        injectTo: 'head-prepend',
      }]
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '404.html', source: spaFallbackPage(base) })
    },
  }
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...pickViteEnv(process.env) }
  const base = normalizeBase(env.VITE_BASE)
  const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return {
  base,
  plugins: [
    react(),
    !isTest && lighthouseHtml({ base, env }),
    !isTest && VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'favicon-32x32.png', 'favicon-16x16.png', 'apple-touch-icon.png', 'icon-192x192.png', 'icon-512x512.png'],
      manifest: {
        name: 'Lighthouse Dashboard',
        short_name: 'Lighthouse',
        description: 'Real-time team monitoring dashboard for book digitization teams',
        theme_color: '#0A0A0A',
        background_color: '#0A0A0A',
        display: 'standalone',
        start_url: base,
        scope: base,
        orientation: 'portrait-primary',
        icons: [
          {
            src: 'icon-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: 'icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: 'icon-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          },
          {
            src: 'apple-touch-icon.png',
            sizes: '180x180',
            type: 'image/png'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        navigateFallback: `${base}index.html`,
        navigateFallbackDenylist: [new RegExp(`^${escapedBase}api`)],
      }
    })
  ].filter(Boolean),
  resolve: {
    alias: {
      '@': '/src',
    },
  },
  test: {
    include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    exclude: ['tests/**', 'node_modules/**'],
    globals: true,
    // Business logic runs on Cairo time; pin it so tests pass on any machine.
    env: { TZ: 'Africa/Cairo' },
    setupFiles: ['./src/test/setupTimezone.js'],
    // TZ changes only take effect in a child process, not in a worker thread.
    pool: 'forks',
  },
  }
})

function pickViteEnv(source) {
  return Object.fromEntries(Object.entries(source).filter(([k]) => k.startsWith('VITE_')))
}
