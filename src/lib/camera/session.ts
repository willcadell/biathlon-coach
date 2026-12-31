// The camera trainer: a small camera and motion sensor at the muzzle that works out where the rifle points from a printed
// sheet. The board does the seeing and sends one short line of text per event; this file turns those lines into aim
// points and shots in the same units as the optical sensor trainer (millimetres at 5 m, +x right, +y up, origin at
// Charlie), so a session is saved and replayed like any other. No browser code here, so it can be tested.
//
// Lines from the board (its millimetres are at 50 m, +y down):
//   a,x,y                  where the rifle points now
//   t,n,x,y,hold,follow,turn   a shot (turn: the camera's roll, tenths of a degree; older board scripts leave it off)
//   p,n,ms,x,y;ms,x,y;...  the path around that shot, ms from the trigger
//   c,target,done,total    calibrating: aim at this target next
//   z,worst,total,left,rough   calibrated (total 0: the saved calibration is in use)
//   w,pictures,found%,brightness   once a second
//   o,n   i,reason   e,view   e,moving,mm   f

import { scoreShot } from '../sensor/scoring'
import { DISC_DIAMETER_MM, TARGET_SPACING_MM, targetCentre } from '../sensor/scoring'
import type { TrackRow } from '../sensor/route'
import { parseFrame, type CameraFrame } from './view'
import { findShift, turned, type Shift } from './zero'
import { findCreep, type CreepWay } from './creep'
import { sensorShotsFrom, type ShotMarkLike } from '../sensorStats'
import type { CameraShot, Position, SensorShot } from '../types'

export const CAMERA_TARGETS = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'] as const

/** The board waits this long after a shot, recording the follow-through, before it reports it. */
export const REPORT_DELAY_MS = 540

export interface Guide { current: number; total: Record<number, number>; taken: Record<number, number> }

export interface CameraMark extends ShotMarkLike { t: number }

const toSession = (x50: number, y50: number) => ({ x: x50 / 10, y: -y50 / 10 })

/** The fewest shots a zero can be taken from, for a session to be worth keeping. */
export const ZERO_SHOTS = 5
/** Shots after which the zero is set and then left alone, so a shot never turns from hit to miss. Standing scatter is
 *  wider, so it takes more. */
export const SET_AFTER: Record<Position, number> = { prone: 5, standing: 10 }
/** How far (5 mm units) the last five shots' own zero may sit from the set one before something looks to have moved. */
const MOVED: Record<Position, number> = { prone: 6, standing: 15 }

interface Raw { x: number; y: number; roll: number; t: number; boardNumber: number; hold: number; follow: number; trace: [number, number, number][] }

export class CameraSession {
  /** Null once ready; otherwise the target the board wants aimed at, while calibrating. */
  guide: Guide | null = null
  /** The board is sending positions. */
  calibrated = false
  /** True once the shooter has calibrated by aiming, this session. Until then the zero comes from the shots (zero.ts),
   *  and the board's own saved calibration is only a starting point, since the camera may have moved since. */
  absolute = false
  /** False when the camera cannot find the sheet. */
  inView = true
  brightness: number | null = null
  note = ''
  /** The latest picture of what the camera sees, if it has been asked for. */
  view: CameraFrame | null = null
  /** Everything the board has said but the pictures, each with its time, for working out afterwards what happened. */
  log: string[] = []
  private rawAim: { x: number; y: number } | null = null
  private raw: Raw[] = []
  private rawTrack: TrackRow[] = []
  private trail: { x: number; y: number; t: number }[] = []
  private seen = new Set<string>()
  private rest = ''
  private found: { shots: number; shift: Shift } | null = null
  private drift: { shots: number; moved: boolean } | null = null

  constructor(public position: Position) {}

  /** Text exactly as it arrived, in pieces of any size. Lines marked "@" (USB) and unmarked ones (Bluetooth) are both read. */
  receive(chunk: string, t: number): void {
    const lines = (this.rest + chunk).split('\n')
    this.rest = lines.pop() ?? ''
    for (const line of lines) this.line(line.replace(/\r$/, '').replace(/^@/, ''), t)
  }

  /** A new connection: half a line from the old one is of no use. */
  reset(): void { this.rest = '' }

  /** Too few shots to say anything about where they landed, even on finishing. */
  get zeroing(): boolean { return !this.absolute && this.raw.length < ZERO_SHOTS }

  /** The zero is not set yet: nothing is shown as hit or miss, since it could still change. */
  get settling(): boolean { return !this.absolute && this.raw.length < SET_AFTER[this.position] }

  /** True if the latest five shots no longer fit the set zero: most likely the camera has shifted. */
  get moved(): boolean {
    const set = SET_AFTER[this.position]
    if (this.absolute || this.raw.length < set + 5) return false
    if (this.drift?.shots !== this.raw.length) {
      const now = findShift(this.raw.slice(-5)), was = this.shift
      this.drift = { shots: this.raw.length, moved: Math.hypot(now.dx - was.dx, now.dy - was.dy) > MOVED[this.position] }
    }
    return this.drift.moved
  }

  /** High or low if the shots have been climbing or falling steadily: the sign of a case tipping on the muzzle. */
  get creep(): CreepWay | null { return findCreep(this.marks, this.position) }

  /** From the shots up to the number that sets it; before that it is the best guess so far. */
  private get shift(): Shift {
    if (this.absolute || !this.raw.length) return { dx: 0, dy: 0 }
    const shots = Math.min(this.raw.length, SET_AFTER[this.position])
    if (this.found?.shots !== shots) this.found = { shots, shift: findShift(this.raw.slice(0, shots)) }
    return this.found.shift
  }

  /** What to add to a position recorded around shot number i (from 0); beyond the last shot, as for the last. */
  private correction(i = this.raw.length - 1): Shift {
    return this.raw.length ? turned(this.shift, this.raw[Math.max(0, Math.min(i, this.raw.length - 1))].roll) : { dx: 0, dy: 0 }
  }

  /** What the zero is adding to the board's own positions right now. */
  get offset(): Shift { return this.correction() }

  get aim(): { x: number; y: number } | null {
    const by = this.correction()
    return this.rawAim && { x: this.rawAim.x + by.dx, y: this.rawAim.y + by.dy }
  }

  get marks(): CameraMark[] {
    return this.raw.map((s, i) => {
      const by = this.correction(i)
      const x = s.x + by.dx, y = s.y + by.dy
      return { n: i + 1, x, y, hit: scoreShot(x, y, this.position).hit, t: s.t }
    })
  }

  get track(): TrackRow[] {
    return this.rawTrack.map((row): TrackRow => {
      const by = this.correction(row[3])
      return [row[0], row[1] + by.dx, row[2] + by.dy, row[3]]
    })
  }

  trace(t: number): { x: number; y: number }[] {
    const by = this.correction()
    return this.trail.filter((p) => p.t >= t - 2500).map((p) => ({ x: p.x + by.dx, y: p.y + by.dy }))
  }

  line(text: string, t: number): void {
    if (text.startsWith('v,')) { this.view = parseFrame(text, t) ?? this.view; return }
    if (text) this.log.push(`${Math.round(t)} ${text}`)
    const f = text.split(',')
    const n = f.slice(1).map(Number)
    const numbers = (count: number) => n.length >= count && n.slice(0, count).every(Number.isFinite)
    switch (f[0]) {
      case 'a': {
        if (!numbers(2)) return
        const p = toSession(n[0], n[1])
        if (!this.calibrated) this.ready()
        this.rawAim = p
        this.trail.push({ ...p, t })
        while (this.trail.length && this.trail[0].t < t - 3000) this.trail.shift()
        this.rawTrack.push([t, p.x, p.y, this.raw.length])
        return
      }
      case 't': {
        if (!numbers(5) || this.seen.has(text)) return     // the board sends its shots again after a lost connection
        this.seen.add(text)
        const p = toSession(n[1], n[2])
        const at = Math.max(t - REPORT_DELAY_MS, this.raw[this.raw.length - 1]?.t ?? 0)
        // A sixth figure, if the board sends it: how far the camera is turned, in tenths of a degree, clockwise on the
        // board's y-down sheet, so the other way round here.
        const roll = Number.isFinite(n[5]) ? (-n[5] / 10) * (Math.PI / 180) : 0
        this.raw.push({ ...p, roll, t: at, boardNumber: n[0], hold: Math.round(n[3]) / 10, follow: Math.round(n[4]) / 10, trace: [] })
        for (const row of this.rawTrack) if (row[0] > at && row[3] === this.raw.length - 1) row[3] = this.raw.length   // what came after belongs to the next shot
        this.note = ''
        return
      }
      case 'p': {
        const comma = text.indexOf(',', 2)
        const board = Number(text.slice(2, comma))
        const shot = [...this.raw].reverse().find((s) => s.boardNumber === board)
        if (!shot || shot.trace.length) return
        for (const part of text.slice(comma + 1).split(';')) {
          const [ms, x, y] = part.split(',').map(Number)
          if (![ms, x, y].every(Number.isFinite)) continue
          const p = toSession(x, y)
          shot.trace.push([ms, p.x, p.y])
        }
        return
      }
      case 'c': {
        if (!numbers(3)) return
        const [current, done, total] = n
        const targets = total === 1 ? [current] : Array.from({ length: total }, (_, i) => i)
        if (this.guide && done > 0 && current !== this.guide.current) this.note = `Got ${CAMERA_TARGETS[this.guide.current]}.`
        this.guide = {
          current,
          total: Object.fromEntries(targets.map((i) => [i, 1])),
          taken: Object.fromEntries(targets.map((i, k) => [i, k < done ? 1 : 0])),
        }
        this.calibrated = false
        this.absolute = false
        this.found = null
        this.rawAim = null
        this.trail = []
        return
      }
      case 'z': {
        if (!numbers(2)) return
        this.ready()
        const [worst, total] = n
        // Total 0: the board is running on what it had. It says so again after a lost connection, which changes nothing.
        if (total === 0) return
        this.absolute = true
        const left = f[3] ?? ''
        const named = left.split('').map((l) => CAMERA_TARGETS['ABCDE'.indexOf(l)]).filter(Boolean)
        this.note = total < 2 ? 'Zeroed on Charlie.'
          : f[4] === '1' ? `Calibrated, but roughly: the five disagree by up to ${worst} mm at 50 m. Calibrate again for better.`
          : named.length ? `Calibrated. ${named.join(' and ')} did not match the others and ${named.length > 1 ? 'were' : 'was'} left out.`
          : `Calibrated: all five targets agree within ${worst} mm at 50 m.`
        return
      }
      case 'm':
        // Centring takes Charlie as where the sights point, so the camera drops any calibration it was waiting for.
        this.note = f[1] !== '1' ? 'Could not centre: the camera did not find the sheet. Check the aim and the light.'
          : this.guide ? 'View centred on the sheet. Now just shoot, or tap Quick zero first.' : 'View centred on the sheet.'
        if (f[1] === '1') this.guide = null
        return
      case 'w':
        if (!numbers(3)) return
        this.inView = n[1] >= 50
        this.brightness = n[2]
        if (!this.inView) this.rawAim = null
        return
      case 'o': this.note = `Shot ${n[0]}: the target was out of view when the trigger broke.`; return
      case 'i': this.note = `Not counted: ${f.slice(1).join(',')}.`; return
      case 'e': this.note = f[1] === 'view'
        ? 'Not taken: the camera cannot see the target. Check the aim and the light, then try again.'
        : 'Not taken: the rifle was still moving. Let it settle, then try again.'; return
      case 'f': this.note = 'The five did not agree with each other, so calibration has started again from Alpha.'; return
    }
  }

  private ready(): void {
    this.calibrated = true
    this.guide = null
  }

  get hits(): number { return this.marks.filter((m) => m.hit).length }

  /** The shots as they are saved. The board sees 30 pictures a second and sends only 10 aim points, so its own figure for
   *  steadiness is better than one worked out from those points. */
  shots(): SensorShot[] {
    return sensorShotsFrom(this.marks, this.track).map((s, i) => {
      const raw = this.raw[i], by = this.correction(i)
      const trace = raw.trace.map(([ms, x, y]): [number, number, number] => [ms, x + by.dx, y + by.dy])
      const camera: CameraShot = { follow: raw.follow, ...measure(trace, s, this.position), trace }
      if (!this.absolute) camera.selfZeroed = true
      return { ...s, hold: raw.hold, camera }
    })
  }
}

const mean = (points: [number, number, number][]) => ({
  x: points.reduce((s, p) => s + p[1], 0) / points.length,
  y: points.reduce((s, p) => s + p[2], 0) / points.length,
})

/** The jump as the trigger broke (where the aim was just before, against where it was just after), and how long it had
 *  already been on the disc. */
export function measure(trace: [number, number, number][], shot: { x: number; y: number }, position: Position): { jump: number | null; onTarget: number | null } {
  const before = trace.filter((p) => p[0] >= -300 && p[0] <= -80)
  const after = trace.filter((p) => p[0] >= -20 && p[0] <= 110)
  let jump: number | null = null
  if (before.length >= 2 && after.length >= 2) {
    const a = mean(before), b = mean(after)
    jump = Math.round(Math.hypot(b.x - a.x, b.y - a.y) * 10) / 10
  }
  const centre = targetCentre(cameraTargetOf(shot.x))
  const radius = DISC_DIAMETER_MM[position] / 2
  const lead = trace.filter((p) => p[0] <= 0)
  let onTarget: number | null = null
  if (lead.length) {
    let from = 0
    for (let i = lead.length - 1; i >= 0 && Math.hypot(lead[i][1] - centre.x, lead[i][2] - centre.y) <= radius; i--) from = lead[i][0]
    onTarget = Math.round(-from)
  }
  return { jump, onTarget }
}

export const cameraTargetOf = (x: number): number => Math.max(0, Math.min(4, Math.round(x / TARGET_SPACING_MM) + 2))
