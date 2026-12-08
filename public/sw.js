// Cache the app shell so the range works without signal, or while the site is having trouble.
//
// Pages (the shell, and any address opened directly) are fetched fresh when online, so a new
// version is seen the moment it is published, with the cached copy as the fallback: when there is
// no connection, and also when the server answers with an error (a 5xx such as Cloudflare's 526).
// Only good answers are ever cached, so an error page can never replace the working app.
// Everything else is the hashed build output: its filename changes whenever its content does, so
// serving it straight from the cache once it is there is both correct and exactly what makes the
// range work with no signal.
const CACHE = 'biathlon-coach-v3'
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg']
// Where the last server error is noted for the app to report once it is running (see lib/telemetry.ts).
const ERROR_NOTE = '/__last-server-error'

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
      // An earlier version could cache an error page. Throw any of those out.
      const cache = await caches.open(CACHE)
      for (const request of await cache.keys()) {
        const res = await cache.match(request)
        if (res && !res.ok) await cache.delete(request)
      }
    })(),
  )
  self.clients.claim()
})

async function put(request, response) {
  if (!response.ok) return
  const cache = await caches.open(CACHE)
  await cache.put(request, response)
}

async function noteServerError(status) {
  const cache = await caches.open(CACHE)
  await cache.put(ERROR_NOTE, new Response(JSON.stringify({ status, at: new Date().toISOString() })))
}

/** Network first; the saved copy when there is no network or the server answers with an error. */
async function page(request) {
  const saved = async () => (await caches.match(request)) ?? caches.match('/index.html')
  let res
  try {
    res = await fetch(request)
  } catch (e) {
    const copy = await saved()
    if (copy) return copy
    throw e
  }
  if (res.status >= 500) {
    const copy = await saved()
    if (copy) {
      void noteServerError(res.status)
      return copy
    }
    return res
  }
  void put(request, res.clone())
  return res
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  // Never cache API traffic, and never interfere with it.
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return

  if (event.request.mode === 'navigate' || SHELL.includes(url.pathname)) {
    event.respondWith(page(event.request))
    return
  }

  event.respondWith(
    caches.match(event.request).then(
      (hit) =>
        hit ??
        fetch(event.request).then((res) => {
          void put(event.request, res.clone())
          return res
        }),
    ),
  )
})
