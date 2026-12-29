const CACHE_NAME = "scrollshot-7f9c4e80"
const PRECACHE_URLS = [
  "./",
  "./apple-touch-icon.png?v=2",
  "./assets/index-BBl20tp7.css",
  "./assets/index-CICqa_oK.js",
  "./assets/match.worker-Ch7-t1Wa.js",
  "./icon-192.png",
  "./icon-192.png?v=2",
  "./icon-512.png?v=2",
  "./index.html",
  "./manifest.webmanifest?v=2"
]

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
