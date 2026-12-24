import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

const CSP = [
  "default-src 'self'",
  "connect-src 'self' https://api.transitous.org https://tiles.openfreemap.org https://data.iledefrance-mobilites.fr",
  "img-src 'self' data: blob:",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
].join('; ')

const contentSecurityPolicy: Plugin = {
  name: 'content-security-policy',
  apply: 'build',
  transformIndexHtml: () => [{
    tag: 'meta',
    attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
    injectTo: 'head-prepend',
  }],
}

const precacheList: Plugin = {
  name: 'precache-list',
  apply: 'build',
  writeBundle({ dir }, bundle) {
    const icons = readdirSync('public/icons').map((file) => `icons/${file}`)
    const built = Object.keys(bundle).filter((file) => file.startsWith('assets/') && !file.endsWith('.map'))
    writeFileSync(join(dir!, 'precache.json'), JSON.stringify(['./', 'manifest.webmanifest', ...icons, ...built]))
  },
}

export default defineConfig({
  base: './',
  define: { __BUILD__: JSON.stringify(process.env['GITHUB_SHA'] ?? String(Date.now())) },
  plugins: [contentSecurityPolicy, precacheList],
  server: { port: 4180, strictPort: true },
  preview: { port: 4180, strictPort: true },
  worker: { format: 'es' },
  build: {
    target: 'es2023',
    chunkSizeWarningLimit: 1200,
    rolldownOptions: {
      input: { index: 'index.html', sw: 'src/sw.ts' },
      output: { entryFileNames: ({ name }) => (name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js') },
    },
  },
})
