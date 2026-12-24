declare const self: ServiceWorkerGlobalScope
declare const __BUILD__: string

const PREFIX = 'onyva-'
const CACHE = `${PREFIX}${__BUILD__}`
const SLOW_NETWORK_MS = 3000

// Module scripts send an Origin header the precache requests did not have.
const cached = async (request: Request | string) => (await caches.open(CACHE)).match(request, { ignoreVary: true })

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const response = await fetch('precache.json', { cache: 'no-cache' })
    const files = await response.json() as string[]
    const cache = await caches.open(CACHE)
    await cache.addAll(files.map((file) => new Request(file, { cache: 'no-cache' })))
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const outdated = (await caches.keys()).filter((key) => key.startsWith(PREFIX) && key !== CACHE)
    await Promise.all(outdated.map((key) => caches.delete(key)))
    await self.clients.claim()
  })())
})

async function openPage(request: Request) {
  const saved = await cached('./')
  try {
    return await fetch(request, saved && { signal: AbortSignal.timeout(SLOW_NETWORK_MS) })
  } catch (error) {
    if (saved) return saved
    throw error
  }
}

const openFile = async (request: Request) => await cached(request) ?? fetch(request)

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return
  event.respondWith(request.mode === 'navigate' ? openPage(request) : openFile(request))
})

export {}
