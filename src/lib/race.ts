/** Small rules about a race session: its laps, and keeping its stage times with its date. */
import { RACE_STAGES, type MetalBout, type RaceType } from './types'

/** "7.5 km", or nothing when the length was not recorded. */
export const formatKm = (km: number | null | undefined): string => (km && km > 0 ? `${Number(km.toFixed(2))} km` : '')

/** A lap before each shoot, and one to the finish. */
export const raceLaps = (type: RaceType): number => RACE_STAGES[type].length + 1

const toHundredths = (n: number) => Math.round(n * 100) / 100

// The athlete gives the lap length. What is stored is the whole course (lap × laps),
// so races recorded before laps were asked for still read correctly.
export const lapKm = (courseKm: number | null | undefined, type: RaceType): number | null =>
  courseKm && courseKm > 0 ? toHundredths(courseKm / raceLaps(type)) : null

export const courseKmFor = (lap: number | null, type: RaceType): number | null =>
  lap ? toHundredths(lap * raceLaps(type)) : null

/** "3 × 2.5 km", or nothing when the lap length was not recorded. */
export const formatLaps = (courseKm: number | null | undefined, type: RaceType): string => {
  const lap = lapKm(courseKm, type)
  return lap ? `${raceLaps(type)} × ${formatKm(lap)}` : ''
}

/** A typed length as kilometres: null when empty, undefined when it is not a usable number. */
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
