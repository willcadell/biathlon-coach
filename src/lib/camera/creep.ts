// A camera case that is slowly tipping on the muzzle reads each shot a little further the same way. An athlete aiming
// through the sights does not do that, so a steady run in one direction is worth a word: check the case. Zeroing cannot
// take it out, since it removes a fixed tilt, not a moving one.

import { DISC_DIAMETER_MM } from '../sensor'
import type { Position } from '../types'

export type CreepWay = 'high' | 'low'

// Over the last WINDOW shots (at least AT_LEAST), pairs must mostly run the same way (STEADY, Kendall's tau) and the run
// must cover FAR disc widths. Picked by simulation: a false call is rare even with a rough standing hold, and a camera
// tipping by a few millimetres a shot is caught by the sixth to eighth.
const WINDOW = 8
const AT_LEAST = 6
const STEADY = 0.75
const FAR = 3

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b), m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

function trend(v: number[]): { tau: number; change: number } {
  let same = 0
  const slopes: number[] = []
  for (let i = 0; i < v.length; i++) {
    for (let j = i + 1; j < v.length; j++) {
      same += Math.sign(v[j] - v[i])
      slopes.push((v[j] - v[i]) / (j - i))
    }
  }
  return { tau: same / slopes.length, change: median(slopes) * (v.length - 1) }
}

/** The first steady climb or fall in these shots, in order, or null. Positions are as shown, +y up. Only up and down is
 *  watched: that is the way a case tips, and sideways it cannot be told reliably from the athlete moving to another disc. */
export function findCreep(shots: { y: number }[], position: Position): CreepWay | null {
  const y = shots.map((s) => s.y)
  const far = FAR * DISC_DIAMETER_MM[position]
  for (let n = AT_LEAST; n <= y.length; n++) {
    const { tau, change } = trend(y.slice(Math.max(0, n - WINDOW), n))
    if (Math.abs(tau) >= STEADY && Math.abs(change) >= far) return change > 0 ? 'high' : 'low'
  }
  return null
}
