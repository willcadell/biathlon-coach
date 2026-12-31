// Coaching from camera-trainer shots: what happened on a shot, what keeps happening, the one thing to work on and whether
// it is getting better. Written for an athlete with no coach watching. All distances here are millimetres at 50 m.
//
// The limits (how big a jump or wobble is worth mentioning) are our own starting points, set against the size of the disc.
// They are not from research, and should be adjusted once there are real sessions to check them against.

import { DISC_DIAMETER_MM, targetCentre } from '../sensor/scoring'
import { median } from '../sensor/records'
import type { Position, SensorSession, SensorShot } from '../types'

const at50 = (mm5: number) => mm5 * 10

export type Fault = 'release' | 'alignment' | 'hold' | 'follow'

export interface Limits { radius: number; jump: number; hold: number; follow: number }

export function limits(position: Position): Limits {
  const radius = (DISC_DIAMETER_MM[position] / 2) * 10
  return { radius, jump: Math.max(10, radius * 0.35), hold: Math.max(10, radius * 0.5), follow: Math.max(22, radius) }
}

/** One shot's measures, at 50 m. Null where the trainer could not measure it. */
export interface ShotFacts {
  n: number
  hit: boolean
  /** From the centre of its disc: +dx right, +dy up. */
  dx: number
  dy: number
  dist: number
  hold: number | null
  jump: number | null
  /** Which way it jumped. */
  jumpWay: string
  follow: number | null
  onTarget: number | null
  /** The zero came from the shots: "off" means off the shooter's own group. */
  selfZeroed: boolean
}

/** "low right", "high", "left": the way a point sits from another, +x right and +y up. */
export function way(dx: number, dy: number): string {
  const size = Math.hypot(dx, dy)
  if (size === 0) return 'centre'
  const v = Math.abs(dy) > size * 0.38 ? (dy > 0 ? 'high' : 'low') : ''
  const h = Math.abs(dx) > size * 0.38 ? (dx > 0 ? 'right' : 'left') : ''
  return [v, h].filter(Boolean).join(' ')
}

export function facts(shot: SensorShot): ShotFacts {
  const c = targetCentre(shot.target)
  const dx = at50(shot.x - c.x), dy = at50(shot.y - c.y)
  const cam = shot.camera
  let jumpWay = ''
  if (cam?.trace.length) {
    const near = (from: number, to: number) => cam.trace.filter((p) => p[0] >= from && p[0] <= to)
    const a = near(-300, -80), b = near(-20, 110)
    if (a.length && b.length) {
      const avg = (ps: typeof a, i: 1 | 2) => ps.reduce((s, p) => s + p[i], 0) / ps.length
      jumpWay = way(avg(b, 1) - avg(a, 1), avg(b, 2) - avg(a, 2))
    }
  }
  return {
    n: shot.n, hit: shot.hit, dx, dy, dist: Math.hypot(dx, dy),
    hold: shot.hold === null ? null : at50(shot.hold),
    jump: cam?.jump == null ? null : at50(cam.jump),
    jumpWay,
    follow: cam ? at50(cam.follow) : null,
    onTarget: cam?.onTarget ?? null,
    selfZeroed: cam?.selfZeroed ?? false,
  }
}

const jumped = (f: ShotFacts, l: Limits) => f.jump !== null && f.jump > l.jump && f.jump > 1.5 * (f.hold ?? 0)
const wobbled = (f: ShotFacts, l: Limits) => f.hold !== null && f.hold > l.hold
const cameOff = (f: ShotFacts, l: Limits) => f.follow !== null && f.follow > l.follow

export interface Cue { tone: 'good' | 'watch'; title: string; detail: string }

const mm = (v: number) => `${Math.round(v)} mm`

/** The one thing worth saying about a shot, most useful first. While still zeroing, nothing that depends on where it
 *  landed can be said. */
export function shotCue(f: ShotFacts, position: Position, zeroing = false): Cue {
  const l = limits(position)
  if (jumped(f, l)) return { tone: 'watch', title: `Moved ${f.jumpWay || 'off'} as the trigger broke`, detail: `The rifle jumped ${mm(f.jump!)} at the release. Keep adding pressure without deciding when it fires.` }
  if (wobbled(f, l)) return { tone: 'watch', title: 'Fired while the hold was still moving', detail: `It was wandering ${mm(f.hold!)}. Let it settle, or come off and start the shot again.` }
  if (cameOff(f, l)) return { tone: 'watch', title: 'Came off straight after the shot', detail: `The rifle moved ${mm(f.follow!)} in the next half second. Stay in the sights until you have called it.` }
  if (zeroing) return { tone: 'good', title: 'Counted', detail: 'Nothing to fix in the hold or the release.' }
  if (!f.hit && f.selfZeroed) return { tone: 'watch', title: `${way(f.dx, f.dy)} of your group`.replace(/^./, (c) => c.toUpperCase()), detail: `Quiet release, but ${mm(f.dist)} from where your shots usually sit.` }
  if (!f.hit) return { tone: 'watch', title: `Settled ${way(f.dx, f.dy)} of the disc`, detail: `Quiet release, but pointing ${mm(f.dist)} off. That is where you settled, not the trigger.` }
  if (f.dist > l.radius * 0.6) return { tone: 'good', title: `Hit, ${way(f.dx, f.dy)} side`, detail: 'Steady and clean, near the edge. Settle fully in the middle before you take up the trigger.' }
  return { tone: 'good', title: 'Clean shot', detail: f.jump === null ? 'Steady hold, and you stayed on it.' : 'Steady hold, quiet release, and you stayed on it.' }
}

export interface Measures {
  shots: number
  hits: number
  /** Medians; null if no shot had it. */
  hold: number | null
  jump: number | null
  follow: number | null
  onTarget: number | null
  /** The average miss direction: where the middle of the group sits from the disc centres. */
  groupX: number
  groupY: number
  /** Scatter about that middle. */
  spreadX: number
  spreadY: number
  /** The group's position means nothing: the zero was taken from these shots. */
  selfZeroed: boolean
  counts: Record<Fault, number>
}

const mid = (values: (number | null)[]) => {
  const v = values.filter((x): x is number => x !== null)
  return v.length ? median(v) : null
}
const avg = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0)

export function measures(shots: SensorShot[], position: Position): Measures {
  const l = limits(position)
  const f = shots.map(facts)
  const groupX = avg(f.map((s) => s.dx)), groupY = avg(f.map((s) => s.dy))
  return {
    shots: f.length, hits: f.filter((s) => s.hit).length,
    hold: mid(f.map((s) => s.hold)), jump: mid(f.map((s) => s.jump)), follow: mid(f.map((s) => s.follow)), onTarget: mid(f.map((s) => s.onTarget)),
    groupX, groupY,
    spreadX: Math.sqrt(avg(f.map((s) => (s.dx - groupX) ** 2))),
    spreadY: Math.sqrt(avg(f.map((s) => (s.dy - groupY) ** 2))),
    selfZeroed: shots.some((s) => s.camera?.selfZeroed),
    counts: {
      release: f.filter((s) => jumped(s, l)).length,
      hold: f.filter((s) => wobbled(s, l)).length,
      follow: f.filter((s) => cameOff(s, l)).length,
      // Shots that sat off the same way as the group, with nothing wrong at the release.
      // Never without a calibration: a zero taken from the shots centres the group by construction.
      alignment: f.some((s) => s.selfZeroed) ? 0 : f.filter((s) => !jumped(s, l) && s.dist > l.radius * 0.5 && s.dx * groupX + s.dy * groupY > 0).length,
    },
  }
}

export interface Focus {
  fault: Fault
  title: string
  /** What the shots showed, in numbers. */
  evidence: string
  /** What it means, for someone without a coach. */
  meaning: string
  /** The one thing to do on the next five. */
  next: string
  /** A drill in the app's drill library. */
  drillId: string
  /** The measure to watch, and its value this time, so the next session can say whether it moved. */
  measure: { label: string; value: number; unit: 'mm' | 'shots' }
}

/** The fewest shots worth drawing a pattern from. */
export const MIN_SHOTS = 5

function describe(fault: Fault, m: Measures, position: Position): Focus {
  const of = `${m.counts[fault]} of ${m.shots} shots`
  const share = Math.round((m.counts[fault] / m.shots) * 100)
  switch (fault) {
    case 'release': return {
      fault, title: 'A quieter release', drillId: 'plateau-trigger',
      evidence: `The rifle jumped as the trigger broke on ${of}.`,
      meaning: 'You are deciding when to fire, and the hand moves with the decision. Take up most of the weight early, then add to it slowly until the shot surprises you.',
      next: 'Next five: take up to the plateau, then count “and… and…” while you add pressure.',
      measure: { label: 'shots with a jump at release', value: share, unit: 'shots' },
    }
    case 'hold': return {
      fault, title: position === 'standing' ? 'A calmer standing hold' : 'A calmer hold', drillId: position === 'standing' ? 'hold-build' : 'position-build',
      evidence: `The hold was still moving on ${of} (typically ${mm(m.hold ?? 0)}).`,
      meaning: 'The shot is going before the rifle has settled. Bone and sling should carry it; muscle holding shows up as wandering.',
      next: 'Next five: if it has not settled by your count, come off and start again.',
      measure: { label: 'typical hold wander', value: Math.round(m.hold ?? 0), unit: 'mm' },
    }
    case 'follow': return {
      fault, title: 'Stay on it after the shot', drillId: 'follow-through',
      evidence: `The rifle left the target within half a second on ${of}.`,
      meaning: 'Looking up to see the result starts before the shot has finished. On snow that moves the bullet.',
      next: 'Next five: after each click, say where it went before you move.',
      measure: { label: 'typical movement after the shot', value: Math.round(m.follow ?? 0), unit: 'mm' },
    }
    case 'alignment': return {
      fault, title: 'Settle where you mean to', drillId: 'npa-check',
      evidence: `Your group sits ${mm(Math.hypot(m.groupX, m.groupY))} ${way(m.groupX, m.groupY)} of centre.`,
      meaning: 'The camera is calibrated to your sights, so this is not the sight setting. Your body is most likely pointing the rifle that way and you are steering it back.',
      next: 'Next five: close your eyes, breathe, open them. If you are off, move your hips or feet, not your arms.',
      measure: { label: 'distance of the group from centre', value: Math.round(Math.hypot(m.groupX, m.groupY)), unit: 'mm' },
    }
  }
}

/** The one thing to work on: the fault behind the most shots. Null when there are too few shots or nothing stands out. */
export function focusOf(shots: SensorShot[], position: Position): Focus | null {
  if (shots.length < MIN_SHOTS) return null
  const m = measures(shots, position)
  const l = limits(position)
  const offCentre = Math.hypot(m.groupX, m.groupY) > l.radius * 0.45 && Math.hypot(m.groupX, m.groupY) > Math.hypot(m.spreadX, m.spreadY) * 0.7
  // A fault has to show on at least a third of the shots. Release and alignment count a little more: they cost hits directly.
  const weight: Record<Fault, number> = { release: 1.2, alignment: 1.1, hold: 1, follow: 0.9 }
  const found = (Object.keys(weight) as Fault[])
    .filter((f) => m.counts[f] >= Math.max(2, m.shots / 3) && (f !== 'alignment' || offCentre))
    .sort((a, b) => m.counts[b] * weight[b] - m.counts[a] * weight[a])
  return found.length ? describe(found[0], m, position) : null
}

/** What is going right, so it is kept. */
export function strengths(shots: SensorShot[], position: Position): string[] {
  if (shots.length < MIN_SHOTS) return []
  const m = measures(shots, position)
  const l = limits(position)
  const out: string[] = []
  if (m.jump !== null && m.counts.release <= m.shots / 10) out.push('Your release is quiet: the rifle stays put as the trigger breaks.')
  if (m.hold !== null && m.counts.hold <= m.shots / 10) out.push(`Your hold is settled when you fire (typically ${mm(m.hold)}).`)
  if (m.follow !== null && m.counts.follow <= m.shots / 10) out.push('You stay on the target after the shot.')
  if (!m.selfZeroed && Math.hypot(m.groupX, m.groupY) <= l.radius * 0.25) out.push('Your group is centred.')
  return out.slice(0, 2)
}

/** Patterns that are about the session as a whole, not a single shot. */
export function trends(shots: SensorShot[], position: Position): string[] {
  const out: string[] = []
  const m = measures(shots, position)
  if (shots.length >= 15) {
    const third = Math.floor(shots.length / 3)
    const early = mid(shots.slice(0, third).map((s) => facts(s).hold)), late = mid(shots.slice(-third).map((s) => facts(s).hold))
    if (early !== null && late !== null && late > early * 1.35 && late - early > 4) {
      out.push(`Your hold grew from ${mm(early)} to ${mm(late)} as the session went on. Stop while it is still steady, and build the length up.`)
    }
  }
  if (shots.length >= 8 && m.spreadY > m.spreadX * 1.8 && m.spreadY > limits(position).radius * 0.35) {
    out.push('Your shots spread up and down more than sideways. Check you fire at the same point of each breath.')
  }
  if (shots.length >= 10) {
    const firsts = shots.filter((_, i) => i % 5 === 0), rest = shots.filter((_, i) => i % 5 !== 0)
    const rate = (s: SensorShot[]) => s.filter((x) => x.hit).length / s.length
    if (firsts.length >= 2 && rate(rest) - rate(firsts) >= 0.4) {
      out.push('The first shot of each five misses more than the others. Give it the same checks as the rest before you fire.')
    }
  }
  return out
}

/** Earlier camera sessions in the same position, newest first. */
export function earlierSessions(sessions: SensorSession[], position: Position, before = '9999'): SensorSession[] {
  return sessions
    .filter((s) => s.position === position && s.startedAt < before && s.shots.length >= MIN_SHOTS && s.shots.some((x) => x.camera))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
}

/** Whether what was to be worked on last time has moved. */
export function followUp(shots: SensorShot[], previous: SensorSession): { title: string; text: string; better: boolean | null } | null {
  const was = focusOf(previous.shots, previous.position)
  if (!was) return null
  if (shots.length < MIN_SHOTS) return { title: was.title, text: was.next, better: null }
  const m = measures(shots, previous.position)
  if (was.fault === 'alignment' && m.selfZeroed) return null           // cannot be judged without a calibration
  const now = was.fault === 'release' ? Math.round((m.counts.release / m.shots) * 100)
    : was.fault === 'hold' ? Math.round(m.hold ?? 0)
    : was.fault === 'follow' ? Math.round(m.follow ?? 0)
    : Math.round(Math.hypot(m.groupX, m.groupY))
  const say = (v: number) => (was.measure.unit === 'shots' ? `${v}%` : `${v} mm`)
  const change = was.measure.value - now
  const real = Math.abs(change) >= Math.max(was.measure.unit === 'shots' ? 10 : 3, was.measure.value * 0.15)
  return {
    title: was.title,
    better: real ? change > 0 : null,
    text: `${was.measure.label[0].toUpperCase()}${was.measure.label.slice(1)}: ${say(was.measure.value)} last time, ${say(now)} now. ${real ? (change > 0 ? 'Better.' : 'Worse today.') : 'About the same.'}`,
  }
}

/** A clean: the last five shots all hit, one on each disc in turn, Alpha to Echo or Echo to Alpha. */
export function cleaned(shots: { hit: boolean; target: number }[]): boolean {
  const five = shots.slice(-5)
  if (five.length < 5 || five.some((s) => !s.hit)) return false
  const step = five[1].target - five[0].target
  return Math.abs(step) === 1 && five.every((s, i) => s.target === five[0].target + step * i)
}
