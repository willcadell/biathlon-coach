// Zeroing from the shots themselves. The camera measures the sheet in every picture, so the one thing it cannot know is
// where the sights sit in its view. Shots aimed at the discs in turn give that away: it is the shift that puts them back
// on the row, in order. No holding still and no calibration step, which is what standing needs.
//
// The limit, and it is a real one: a zero found this way swallows any error the shooter makes every time. It says how the
// shots group, not whether the group is where the sights point.

import { targetCentre } from '../sensor/scoring'

export interface Fired {
  x: number
  y: number
  /** How far the camera was turned about the line of sight when this was fired, radians. The shift turns with it. */
  roll: number
}

export interface Shift { dx: number; dy: number }

export function turned(shift: Shift, roll: number): Shift {
  const c = Math.cos(roll), s = Math.sin(roll)
  return { dx: shift.dx * c - shift.dy * s, dy: shift.dx * s + shift.dy * c }
}

// In millimetres at 5 m, squared, so costs compare with squared distances. A shot costs at most CAP (30 mm, more than
// a disc apart); shooting out of turn costs OUT_OF_TURN; PRIOR leans, very gently, towards the zero the trainer already
// had, which is all there is to go on if every shot is at the same disc. Both figures were picked by simulating strings.
const CAP = 30 ** 2
const OUT_OF_TURN = 16 ** 2
const PRIOR = 0.0005

/** The mean with the furthest fifth at each end left out, so a wild shot does not drag the zero. */
function trimmed(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const drop = Math.floor(sorted.length * 0.2)
  const kept = sorted.slice(drop, sorted.length - drop)
  return kept.reduce((a, b) => a + b, 0) / kept.length
}

/** Which disc each shot was most likely at, for one shift and one direction along the row, and how well that fits. */
function assign(shots: Fired[], shift: Shift, step: 1 | -1): { cost: number; discs: number[] } {
  const first = step === 1 ? 0 : 4
  let cost: number[] = []
  const from: number[][] = []
  shots.forEach((shot, i) => {
    const by = turned(shift, shot.roll)
    const next: number[] = [], back: number[] = []
    for (let k = 0; k < 5; k++) {
      const c = targetCentre(k)
      const miss = Math.min(CAP, (shot.x + by.dx - c.x) ** 2 + (shot.y + by.dy - c.y) ** 2)
      if (i === 0) { next[k] = miss + (k === first ? 0 : OUT_OF_TURN); back[k] = -1; continue }
      let best = 0, at = 0
      for (let p = 0; p < 5; p++) {
        // In turn means one disc along from the last shot, so a shot the trainer missed costs one penalty, not every one after.
        const v = cost[p] + (k === (p + step + 5) % 5 ? 0 : OUT_OF_TURN)
        if (p === 0 || v < best) { best = v; at = p }
      }
      next[k] = miss + best; back[k] = at
    }
    cost = next
    from.push(back)
  })
  let k = cost.indexOf(Math.min(...cost))
  const total = cost[k]
  const discs = new Array<number>(shots.length)
  for (let i = shots.length - 1; i >= 0; i--) { discs[i] = k; k = from[i][k] }
  return { cost: total, discs }
}

/** The shift (at roll 0) to add to every shot. Either direction along the row is tried, so there is nothing to set. */
export function findShift(shots: Fired[]): Shift {
  let best: { cost: number; shift: Shift; step: 1 | -1 } = { cost: Infinity, shift: { dx: 0, dy: 0 }, step: 1 }
  const needs = (shot: Fired, k: number) => turned({ dx: targetCentre(k).x - shot.x, dy: targetCentre(k).y - shot.y }, -shot.roll)
  for (const shot of shots.slice(0, 10)) {
    for (let k = 0; k < 5; k++) {
      const shift = needs(shot, k)
      for (const step of [1, -1] as const) {
        const cost = assign(shots, shift, step).cost + PRIOR * shift.dx ** 2
        if (cost < best.cost) best = { cost, shift, step }
      }
    }
  }
  // The best candidate came from one shot; now let them all have a say.
  let shift = best.shift
  for (let pass = 0; pass < 2 && shots.length; pass++) {
    const { discs } = assign(shots, shift, best.step)
    const all = shots.map((s, i) => needs(s, discs[i]))
    shift = { dx: trimmed(all.map((a) => a.dx)), dy: trimmed(all.map((a) => a.dy)) }
  }
  return shift
}
