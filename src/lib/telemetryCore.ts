/** The parts of the instrumentation that decide what may leave the phone. No browser and no database, so tested. */
export type EventKind = 'open' | 'error' | 'server_error' | 'request_failed'
export interface AppEvent { kind: EventKind; status?: number; detail?: string; at: string }

export const MAX_QUEUED = 50

/** Takes out anything that could identify a person or a record, and keeps it short. */
export function scrub(text: string): string {
  return text
    .replace(/https?:\/\/[^\s'")]+/g, (u) => u.split(/[?#]/)[0])
    .replace(/[?&][^\s'")]*/g, '')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
    .replace(/[^\s@]+@[^\s@]+\.[a-z]{2,}/gi, '<email>')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_.-]+/g, '<token>')
    .slice(0, 200)
}

/** Adds an event to the queue: one repeated back to back is kept once, and the oldest fall off the end. */
export function enqueue(queue: AppEvent[], event: AppEvent): AppEvent[] {
  const last = queue[queue.length - 1]
  if (last && last.kind === event.kind && last.status === event.status && last.detail === event.detail) return queue
  return [...queue, event].slice(-MAX_QUEUED)
}
