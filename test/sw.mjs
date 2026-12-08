// The service worker, run against stand-ins for the browser: a server error (Cloudflare's 526) must not replace or
// hide the saved app. Part of `npm test`.
import { readFileSync } from 'node:fs'

let failures = 0
const ok = (name, cond) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`); if (!cond) failures++ }

const ORIGIN = 'https://545.coach'
const keyOf = (r) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).href
function makeCaches() {
  const stores = new Map()
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map())
    const m = stores.get(name)
    return {
      match: async (r) => m.get(keyOf(r))?.clone(),
      put: async (r, res) => void m.set(keyOf(r), res),
      delete: async (r) => m.delete(keyOf(r)),
      keys: async () => [...m.keys()].map((url) => ({ url })),
      addAll: async (list) => { for (const u of list) m.set(keyOf(u), new Response(`shell ${u}`)) },
    }
  }
  return {
    open,
    keys: async () => [...stores.keys()],
    delete: async (n) => stores.delete(n),
    match: async (r) => { for (const n of stores.keys()) { const hit = await (await open(n)).match(r); if (hit) return hit } return undefined },
  }
}

const listeners = {}
const caches = makeCaches()
let network = async () => new Response('fresh')
const self = { addEventListener: (type, fn) => { listeners[type] = fn }, skipWaiting() {}, clients: { claim() {} }, location: { origin: ORIGIN } }
new Function('self', 'caches', 'fetch', readFileSync('public/sw.js', 'utf8'))(self, caches, (r) => network(r))

const run = async (type, event = {}) => {
  let waited
  listeners[type]({ ...event, waitUntil: (p) => { waited = p }, respondWith: (p) => { waited = p } })
  const value = await waited
  await new Promise((r) => setTimeout(r, 5))
  return value
}
const get = (path, mode = 'navigate') => run('fetch', { request: { url: ORIGIN + path, method: 'GET', mode } })
const text = async (res) => (res ? res.clone().text() : '')
const cache = () => caches.open('biathlon-coach-v3')

await run('install')
await (await cache()).put('/assets/old-error.js', new Response('526 page', { status: 526 }))
await run('activate')
ok('sw: an error page cached by an earlier version is thrown out', (await (await cache()).match('/assets/old-error.js')) === undefined)

network = async () => new Response('new build')
ok('sw: online, the page is fetched fresh and saved', (await text(await get('/'))) === 'new build' && (await text(await (await cache()).match('/'))) === 'new build')

network = async () => new Response('Invalid SSL certificate', { status: 526 })
ok('sw: a 526 serves the saved app instead of the error', (await text(await get('/'))) === 'new build')
ok('sw: a 526 does not replace the saved copy', (await text(await (await cache()).match('/'))) === 'new build')
ok('sw: the server error is noted for the app to report', JSON.parse(await text(await (await cache()).match('/__last-server-error'))).status === 526)
ok('sw: an address opened directly falls back to the app too', (await text(await get('/features'))) === 'shell /index.html')

network = async () => { throw new Error('offline') }
ok('sw: with no connection the saved app opens', (await text(await get('/'))) === 'new build')

network = async () => new Response('boom', { status: 502 })
await get('/assets/model.onnx', 'cors')
ok('sw: a failed file download is not cached', (await (await cache()).match('/assets/model.onnx')) === undefined)
network = async () => new Response('weights')
ok('sw: and is fetched again next time', (await text(await get('/assets/model.onnx', 'cors'))) === 'weights' && (await text(await (await cache()).match('/assets/model.onnx'))) === 'weights')

console.log(failures === 0 ? '\nAll service worker checks passed.' : `\n${failures} check(s) failed.`)
if (failures > 0) process.exit(1)
