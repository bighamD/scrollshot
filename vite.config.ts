import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'

function hashText(text: string) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

function createServiceWorker(cacheName: string, precache: string[]) {
  return `const CACHE_NAME = ${JSON.stringify(cacheName)}
const PRECACHE_URLS = ${JSON.stringify(precache, null, 2)}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  )
})

// Cache-first with background revalidation so the app opens instantaneously
// even when the origin is unreachable, slow, or completely offline, while
// still picking up newly deployed builds whenever online.
self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached =
          (await cache.match('./index.html')) || (await cache.match('./'))
        const network = fetch(request)
          .then((response) => {
            if (response.ok) cache.put('./index.html', response.clone())
            return response
          })
          .catch(() => cached)
        if (cached) {
          event.waitUntil(network)
          return cached
        }
        return network
      })
    )
    return
  }

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(request)
      const network = fetch(request)
        .then((response) => {
          if (response.ok) cache.put(request, response.clone())
          return response
        })
        .catch(() => cached)
      if (cached) {
        event.waitUntil(network)
        return cached
      }
      return network
    })
  )
})
`
}

// Emit dist/sw.js with the full built asset list (including hashed JS, CSS,
// and match.worker chunks) so a single online visit caches 100% of the app.
function swPrecachePlugin(): Plugin {
  const staticAssets = [
    './',
    './index.html',
    './manifest.webmanifest?v=2',
    './icon-192.png',
    './icon-192.png?v=2',
    './icon-512.png?v=2',
    './apple-touch-icon.png?v=2',
  ]
  return {
    name: 'scrollshot-sw-precache',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const builtAssets = Object.keys(bundle)
        .filter((file) => file !== 'sw.js')
        .map((file) => './' + file.replace(/\\/g, '/'))
      const precache = Array.from(new Set([...staticAssets, ...builtAssets])).sort()
      const versionHash = hashText(precache.join('\n'))
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: createServiceWorker(`scrollshot-${versionHash}`, precache),
      })
    },
  }
}

export default defineConfig({
  plugins: [vue(), swPrecachePlugin()],
  base: './',
  build: { target: 'es2022' },
})
