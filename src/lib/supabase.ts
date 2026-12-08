import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!url || !anonKey) {
  throw new Error('Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY — check .env.local')
}

/** Dev mode is per browser tab, like the athlete/coach choice: it must not
 *  survive closing the tab, or a forgotten switch would quietly turn a real
 *  training session into test data. */
export const DEV_MODE_KEY = 'biathlon-coach:dev-mode'

export function devModeOn(): boolean {
  try {
    return sessionStorage.getItem(DEV_MODE_KEY) === '1'
  } catch {
    return false
  }
}

type RequestObserver = (path: string, status: number) => void
let observer: RequestObserver | null = null
/** Told about requests that fail: the server's error status, or 0 when it could not be reached. */
export function setRequestObserver(fn: RequestObserver): void {
  observer = fn
}

/** Tells the database which mode each data request is in. The server only
 *  honours it for accounts listed in dev_users, so it can't be used to
 *  reach test data by anyone else. */
const modeAwareRequest: typeof fetch = (input, init) => {
  const requestUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (!devModeOn() || !requestUrl.includes('/rest/v1/')) return fetch(input, init)
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  headers.set('x-dev-mode', '1')
  return fetch(input, { ...init, headers })
}

const observedFetch: typeof fetch = async (input, init) => {
  const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).pathname
  try {
    const res = await modeAwareRequest(input, init)
    if (res.status >= 500) observer?.(path, res.status)
    return res
  } catch (e) {
    if ((e as Error)?.name !== 'AbortError') observer?.(path, 0)
    throw e
  }
}

export const supabase = createClient(url, anonKey, { global: { fetch: observedFetch } })
