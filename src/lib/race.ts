/** Small rules about a race session: its course length, and keeping its stage times with its date. */
import type { MetalBout } from './types'

/** "7.5 km", or nothing when the course length was not recorded. */
export const formatKm = (km: number | null | undefined): string => (km && km > 0 ? `${Number(km.toFixed(2))} km` : '')

/** A typed course length as kilometres: null when empty, undefined when it is not a usable number. */
export function parseKm(text: string): number | null | undefined {
  const t = text.trim().replace(',', '.')
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) && n > 0 && n <= 200 ? Math.round(n * 100) / 100 : undefined
}

/** The stage bouts moved by as much as the race's start moved, so they stay with it (and in order). */
export function shiftStageTimes(bouts: MetalBout[], oldStart: string, newStart: string): MetalBout[] {
  const delta = Date.parse(newStart) - Date.parse(oldStart)
  if (!delta) return []
  return bouts.map((b) => ({ ...b, shotAt: new Date(Date.parse(b.shotAt) + delta).toISOString(), timeSource: 'entered' as const }))
}

/** The time to give a stage added to a race that was shot some time ago: the race's start plus a minute a stage, so
 *  the stages keep their order. Undefined while the race is current, when the moment of entry is the better time. */
export function pastStageTime(raceStart: string, stageIndex: number, now: number = Date.now()): string | undefined {
  const start = Date.parse(raceStart)
  if (now - start < 12 * 3600 * 1000) return undefined
  return new Date(start + stageIndex * 60 * 1000).toISOString()
}
