/**
 * A little instrumentation, so a problem at the range can be seen afterwards: when the app is opened, when it errors,
 * and when a server fails it. A kind, a status code, a short scrubbed detail and the time: never training data, notes
 * or photos. Events wait on the phone while there is no connection and are sent when there is one. Only the platform
 * admin can read them (see the privacy policy), and the database keeps them 90 days.
 */
import { setRequestObserver, supabase } from './supabase'
import { enqueue, scrub, type AppEvent, type EventKind } from './telemetryCore'

const QUEUE = '545.events'
const OPENED = '545.events.openedOn'
const ERROR_NOTE = '/__last-server-error'

function read(): AppEvent[] {
  try { return JSON.parse(localStorage.getItem(QUEUE) ?? '[]') as AppEvent[] } catch { return [] }
}
function write(queue: AppEvent[]) {
  try { localStorage.setItem(QUEUE, JSON.stringify(queue)) } catch { /* instrumentation is never worth an error */ }
}

export function record(kind: EventKind, info: { status?: number; detail?: string; at?: string } = {}): void {
  write(enqueue(read(), { kind, status: info.status, detail: info.detail ? scrub(info.detail) : undefined, at: info.at ?? new Date().toISOString() }))
}

let sending = false
export async function flush(): Promise<void> {
  const queue = read()
  if (sending || queue.length === 0 || navigator.onLine === false) return
  sending = true
  try {
    const { data } = await supabase.auth.getSession()
    if (!data.session) return
    const { error } = await supabase.rpc('log_app_events', { p_events: queue })
    // Keep whatever arrived while sending; on failure keep everything for next time.
    if (!error) write(read().slice(queue.length))
  } catch {
    // Offline or the server is down: that is what the queue is for.
  } finally {
    sending = false
  }
}

/** What the service worker noted when it served the saved app because the server answered with an error. */
async function takeServerErrorNote(): Promise<void> {
  if (!('caches' in window)) return
  const hit = await caches.match(ERROR_NOTE)
  if (!hit) return
  const { status, at } = (await hit.json()) as { status: number; at: string }
  record('server_error', { status, at, detail: 'the site returned an error; the saved app was used' })
  for (const name of await caches.keys()) await (await caches.open(name)).delete(ERROR_NOTE)
}

export function startTelemetry(): void {
  window.addEventListener('error', (e) => record('error', { detail: e.message }))
  window.addEventListener('unhandledrejection', (e) => record('error', { detail: String((e.reason as Error)?.message ?? e.reason) }))
  setRequestObserver((path, status) => {
    // Not the logger's own call, or a failing log would log itself.
    if (!path.endsWith('/log_app_events')) record('request_failed', { status, detail: path })
  })

  const today = new Date().toISOString().slice(0, 10)
  try {
    if (localStorage.getItem(OPENED) !== today) {
      localStorage.setItem(OPENED, today)
      record('open')
    }
  } catch { /* an open not counted is no loss */ }

  const send = () => void takeServerErrorNote().catch(() => undefined).then(flush)
  window.addEventListener('online', send)
  window.setInterval(send, 120_000)
  // Give sign-in a moment to restore before the first send.
  window.setTimeout(send, 4_000)
}
