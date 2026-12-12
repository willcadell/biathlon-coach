import type { MetalBout, MetalTarget, NationalTest, PendingTarget, Position, ShootingDirection, WorkoutEntry } from './types'

/** The five targets, left to right, in the order they're always named. */
export const METAL_TARGETS: readonly MetalTarget[] = ['alpha', 'bravo', 'charlie', 'delta', 'echo']

/** Targets on the range. Fixed by the discipline, not configurable. */
export const DISCS_PER_METAL_BOUT = METAL_TARGETS.length

/** All five hit — the state a fresh bout starts from is all missed instead;
 *  this is for a legacy record that predates per-target recording, where
 *  assuming everything fell is the least wrong guess available. */
export const allHit = (): Record<MetalTarget, boolean> =>
  Object.fromEntries(METAL_TARGETS.map((t) => [t, true])) as Record<MetalTarget, boolean>

export const allMissed = (): Record<MetalTarget, boolean> =>
  Object.fromEntries(METAL_TARGETS.map((t) => [t, false])) as Record<MetalTarget, boolean>

/** A bout saved before targets were recorded individually has no `hits` at
 *  all — read it as a clean run rather than crash on it. */
export const hitsOf = (bout: MetalBout): Record<MetalTarget, boolean> => bout.hits ?? allHit()

export const missCount = (hits: Record<MetalTarget, boolean>) => METAL_TARGETS.filter((t) => !hits[t]).length
export const hitCount = (hits: Record<MetalTarget, boolean>) => METAL_TARGETS.filter((t) => hits[t]).length

export interface MetalStat {
  position: Position
  bouts: number
  totalShots: number
  totalMisses: number
  /** Hits out of every shot in the window, as a percentage. This is the
   *  number a race actually turns on — not group shape, which a metal bout
   *  cannot measure at all. */
  hitRatePct: number
}

/** Hit rate by position, from whatever metal bouts are handed in — the
 *  caller decides the time window, same as the precision-bout findings do. */
export function metalStats(bouts: MetalBout[]): MetalStat[] {
  return (['prone', 'standing'] as Position[])
    .map((position) => {
      const set = bouts.filter((b) => b.position === position)
      const totalShots = set.length * DISCS_PER_METAL_BOUT
      const totalMisses = set.reduce((n, b) => n + missCount(hitsOf(b)), 0)
      return {
        position,
        bouts: set.length,
        totalShots,
        totalMisses,
        hitRatePct: totalShots > 0 ? ((totalShots - totalMisses) / totalShots) * 100 : 0,
      }
    })
    .filter((s) => s.bouts > 0)
}

export interface TargetStat {
  target: MetalTarget
  bouts: number
  misses: number
  missRatePct: number
  hits: number
  /** Biathletes talk in hit rate, not miss rate — bouts is the count that hits
   *  100% of, the same way DISCS_PER_METAL_BOUT is 100% within one bout. */
  hitRatePct: number
}

/** Hit and miss rate per target, across whatever bouts are handed in — the
 *  point of recording hits individually instead of as a bare count: a target
 *  that keeps falling last (or not at all) is a real, fixable pattern, and a
 *  count alone could never show it. */
export function targetStats(bouts: MetalBout[]): TargetStat[] {
  if (bouts.length === 0) return []
  return METAL_TARGETS.map((target) => {
    const misses = bouts.filter((b) => !hitsOf(b)[target]).length
    const hits = bouts.length - misses
    return {
      target,
      bouts: bouts.length,
      misses,
      missRatePct: Math.round((misses / bouts.length) * 100),
      hits,
      hitRatePct: Math.round((hits / bouts.length) * 100),
    }
  })
}

/** A precision bout, a standalone metal bout, or every metal bout sharing one
 *  combo — grouped so a ski-shoot interval session reads as one set of
 *  rounds instead of loose entries, while everything else stays
 *  chronological. Shared between the live workout view and History, so a
 *  combo reads the same way in progress and afterwards. */
export type EntryGroup = WorkoutEntry | { comboId: string; targetZone: number | null; rounds: MetalBout[] }

export function groupEntries(entries: WorkoutEntry[]): EntryGroup[] {
  const seen = new Set<string>()
  const out: EntryGroup[] = []
  for (const e of entries) {
    if (e.kind === 'metal' && e.comboId) {
      if (seen.has(e.comboId)) continue
      seen.add(e.comboId)
      const rounds = entries.filter((x): x is MetalBout => x.kind === 'metal' && x.comboId === e.comboId)
      out.push({ comboId: e.comboId, targetZone: rounds[0]?.targetZone ?? null, rounds })
    } else {
      out.push(e)
    }
  }
  return out
}

/** One thing in a workout, placed where it happened. */
export type TimelineItem =
  | { at: string; group: EntryGroup }
  | { at: string; pending: PendingTarget }
  | { at: string; test: NationalTest }

/**
 * A workout's contents in the order they happened: scored bouts, combos (at their first
 * round), bouts that are shot but not yet photographed, and a National Team test (at the
 * time it was started). The order is by time, so a precision bout shot between two metal
 * bouts sits between them even though its photo comes later.
 */
export function timeline(entries: WorkoutEntry[], pending: PendingTarget[], test?: NationalTest | null): TimelineItem[] {
  const items: TimelineItem[] = [
    ...groupEntries(entries).map((group): TimelineItem => ({ at: 'rounds' in group ? group.rounds[0].shotAt : group.shotAt, group })),
    ...pending.map((p): TimelineItem => ({ at: p.shotAt, pending: p })),
    ...(test ? [{ at: test.startedAt, test } as TimelineItem] : []),
  ]
  return items.sort((a, b) => a.at.localeCompare(b.at))
}

/** "Zone 2 Combo" once a target zone was set when it started, else "Combo". */
export const comboLabel = (targetZone: number | null): string => (targetZone ? `Zone ${targetZone} Combo` : 'Combo')

/** A combo's target heart-rate zone: five choices, not the wider 1-8 the
 *  database still allows (older data, or a value set outside the app, may
 *  still hold one — comboLabel and the zone filters handle that fine, this
 *  is only the set the "Start a combo" dialog offers). */
export const ZONES = [1, 2, 3, 4, 5] as const

/** One colour per zone, low (calm) to high (hardest) — reuses the app's
 *  existing theme-aware tokens rather than fixed hex, so this still reads
 *  correctly in dark mode. */
export const ZONE_COLOR: Record<number, string> = {
  1: 'var(--text-muted)', // grey
  2: 'var(--series-1)', // blue
  3: 'var(--series-3)', // green
  4: 'var(--series-2)', // orange
  5: 'var(--critical)', // red
}

/** Each target's outcome, bout by bout, oldest to newest: true is a hit. The
 *  series a per-target sparkline is drawn from, from whatever bouts are handed
 *  in (so it follows the same filter and window as the figures beside it). */
export function targetSeries(bouts: MetalBout[]): Record<MetalTarget, boolean[]> {
  const ordered = [...bouts].sort((a, b) => a.shotAt.localeCompare(b.shotAt))
  const out = Object.fromEntries(METAL_TARGETS.map((t) => [t, [] as boolean[]])) as Record<MetalTarget, boolean[]>
  for (const b of ordered) {
    const hits = hitsOf(b)
    for (const t of METAL_TARGETS) out[t].push(hits[t])
  }
  return out
}

/** The targets in the order they are fired. Alpha is the leftmost and echo the
 *  rightmost looking downrange, so alpha to echo is left to right. */
export function shotOrder(direction: ShootingDirection): MetalTarget[] {
  return direction === 'echo_to_alpha' ? [...METAL_TARGETS].reverse() : [...METAL_TARGETS]
}
