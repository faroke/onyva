const CACHE = 'onyva-shell-v1'
const SHELL = [
  './', 'style.css', 'app.js', 'lib.js', 'api.js', 'store.js',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key.startsWith('onyva-') && key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()))
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return
  event.respondWith((async () => {
    const cache = await caches.open(CACHE)
    try {
      const response = await fetch(request)
      if (response.ok) event.waitUntil(cache.put(request, response.clone()))
      return response
    } catch (error) {
      const cached = await cache.match(request, { ignoreSearch: true })
      if (cached) return cached
      throw error
    }
  })())
})
