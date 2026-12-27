const CACHE = 'corniche-v4'
const CORE = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/assets/vehicles/vehicles.json',
  '/assets/vehicles/models/dacia_logan_inspired_sedan.glb',
  '/assets/vehicles/models/classic_1970_sedan.glb',
  '/assets/vehicles/models/modern_sports_coupe.glb',
  '/assets/vehicles/models/jdm_hatchback.glb',
  '/assets/vehicles/models/luxury_sedan.glb',
  '/assets/vehicles/models/suv.glb',
  '/assets/vehicles/models/muscle_car.glb',
  '/assets/vehicles/models/pickup_truck.glb',
  '/assets/vehicles/models/city_hatchback.glb',
  '/assets/vehicles/models/classic_coupe.glb',
]

// Hosts often add "Vary: Origin" to static files. Ignore it so a cached file
// always matches its own URL, whatever headers the page request carries.
const match = (request) => caches.match(request, { ignoreVary: true })

async function addAll(cache, urls) {
  // Every file is cached on its own so one missing file does not block the rest.
  await Promise.allSettled([...new Set(urls)].map((url) => cache.add(url)))
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then(async (cache) => {
        await addAll(cache, CORE)
        // Also cache the hashed JS/CSS bundles, textures and fonts that the
        // built index.html needs, so the very first visit works offline too.
        try {
          const res = await fetch('/index.html', { cache: 'no-store' })
          if (!res.ok) return
          const html = await res.clone().text()
          await cache.put('/index.html', res)
          const bundles = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1])
          const extra = new Set()
          for (const url of bundles) {
            try {
              const asset = await fetch(url)
              if (!asset.ok) continue
              const copy = asset.clone()
              await cache.put(url, asset)
              if (url.endsWith('.js')) {
                const text = await copy.text()
                for (const m of text.matchAll(/\/assets\/[A-Za-z0-9_\-.]+\.(?:webp|png|jpe?g|svg|woff2?)/g)) {
                  extra.add(m[0])
                }
              }
            } catch (e) {
              // Skip one missing file and continue with the rest.
            }
          }
          await addAll(cache, [...extra])
        } catch (e) {
          // No network during install: files are cached on the first online load.
        }
      })
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  let url
  try {
    url = new URL(request.url)
  } catch (e) {
    return
  }
  if (url.origin !== self.location.origin) return
  // The multiplayer API and room WebSocket always go to the network.
  if (url.pathname.startsWith('/rooms/') || url.pathname.startsWith('/api/')) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // A 5xx answer or a non-HTML answer (dead host, proxy error, captive
          // portal) means the page cannot load: use the cached page instead.
          const type = response.headers.get('content-type') || ''
          if (response.status >= 500 || !type.includes('text/html')) throw new Error('server error')
          const copy = response.clone()
          caches
            .open(CACHE)
            .then((cache) => cache.put(request, copy))
            .catch(() => {})
          return response
        })
        .catch(async () => (await match(request)) || (await match('/index.html')) || (await match('/'))),
    )
    return
  }

  event.respondWith(
    match(request).then((cached) => {
      if (cached) return cached
      return fetch(request).then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone()
          caches
            .open(CACHE)
            .then((cache) => cache.put(request, copy))
            .catch(() => {})
        }
        return response
      })
    }),
  )
})
