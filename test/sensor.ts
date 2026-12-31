// Checks for the dry-fire sensor trainer's maths: decoding the receiver's records, the shot rule, the learned target map, the calibration
// solver and its quality figures, scoring, and the route simplification. The numbers in the calibration checks come from recorded sessions.
//
// Run with `npm test`.

import { readFileSync } from 'node:fs'
import {
  AimTracker, classify, decodeAimRecord, splitRecords, TargetMap,
  CALIBRATION_PULLS, MODEL_DEFAULT, holdBefore, aimSpeed, currentModel, deriveCentres, groupPulls, needsExtraPull, observeBout, qualityOf, refineModel, solveCalibration,
  nearestTarget, scoreShot, judgeSupport, legStats, simplify, type Pull, type SavedCalibration, type TrackRow,
} from '../src/lib/sensor/index.ts'
import { CameraSession, REPORT_DELAY_MS } from '../src/lib/camera/session.ts'
import { cleaned, facts, focusOf, followUp, shotCue, strengths } from '../src/lib/camera/coach.ts'
import { scoredSessions } from '../src/lib/sensorStats.ts'
import { openLink } from '../src/lib/camera/link.ts'
import { spokenShot, toneFor } from '../src/lib/camera/sound.ts'
import { LAYOUT, parseFrame, quarterTurn, sheetToPicture } from '../src/lib/camera/view.ts'

let failures = 0
const ok = (label: string, cond: boolean, extra = '') => {
  if (!cond) failures += 1
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? '  ' + extra : ''}`)
}
const near = (a: number, b: number, tol = 0.01) => Math.abs(a - b) <= tol

// --- Building records the way the receiver sends them
const int16 = (v: number) => [v & 0xff, (v >> 8) & 0xff]
/** A 17-byte aim record (or a 19-byte trigger record when strength is given), optionally flagged (payload inverted). */
function record(seq: number, p1: [number, number], p2: [number, number], opts: { strength?: number; flagged?: boolean; valid?: boolean } = {}): Uint8Array {
  const trigger = opts.strength !== undefined
  const b = [trigger ? 19 : 17, 0x44, 0x8a, trigger ? 0x90 : 0x8e, 0x05, 0x03, 0xc9, seq, 0, ...int16(p1[0]), ...int16(p1[1]), ...int16(p2[0]), ...int16(p2[1])]
  if (trigger) b.push(opts.valid === false ? 0x80 | 3 : 3, opts.strength as number)
  if (opts.flagged) { b[3] |= 0x40; for (let i = 4; i < b.length; i++) b[i] ^= 0xff }
  return Uint8Array.from(b)
}

// --- Decoding
{
  const aim = record(7, [500, -250], [510, -240])
  const d = decodeAimRecord(aim)
  ok('decode: an aim record gives its two points', d !== null && d.points[0][0] === 500 && d.points[0][1] === -250 && d.points[1][0] === 510 && d.points[1][1] === -240 && d.seq === 7)
  ok('classify: 17 bytes is aim, 19 with the trigger header is trigger', classify(aim) === 'aim' && classify(record(1, [0, 0], [0, 0], { strength: 170 })) === 'trigger')
  const flagged = decodeAimRecord(record(8, [500, -250], [510, -240], { flagged: true }))
  ok('decode: a flagged record is un-inverted', flagged !== null && flagged.flagged && flagged.points[0][0] === 500 && flagged.points[1][1] === -240)
  const flaggedTrigger = decodeAimRecord(record(9, [100, 100], [110, 110], { strength: 169, flagged: true }))
  ok('decode: a flagged trigger record reads its strength after un-inverting (169, not 86)', flaggedTrigger?.trigger?.amplitude === 169 && flaggedTrigger.trigger.valid)
  const bad = decodeAimRecord(record(1, [0, 0], [0, 0], { strength: 170, valid: false }))
  ok('decode: the invalid bit is read', bad?.trigger?.valid === false)

  const two = Uint8Array.from([...aim, ...record(8, [1, 2], [3, 4]).slice(0, 5)])
  const split = splitRecords(two)
  ok('splitRecords: one whole record and the unfinished rest', split.records.length === 1 && split.rest.length === 5)
}

// --- A real excerpt: about two seconds around a pull (npm test runs from the repo root, so the path is relative to it)
{
  const fx = JSON.parse(readFileSync('test/fixtures/sensor-excerpt.json', 'utf8')) as { records: { t: number; kind: string; hex: string }[] }
  const tracker = new AimTracker()
  tracker.flipX = true; tracker.flipY = true; tracker.scale = 3.2
  let samples = 0, shots = 0, echoes = 0
  let shotAt = 0
  for (const r of fx.records) {
    const bytes = Uint8Array.from(r.hex.split(' ').map((h) => parseInt(h, 16)))
    const out = tracker.process(bytes, r.t)
    if (!out) continue
    samples += out.samples.length
    if (out.shot) { shots++; shotAt = out.shot.t }
    if (out.echo) echoes++
  }
  ok('excerpt: every record decodes to two samples', samples === fx.records.length * 2, `${samples} samples from ${fx.records.length} records`)
  ok('excerpt: exactly one shot, at the trigger record', shots === 1 && shotAt === fx.records.find((r) => r.kind === 'trigger')?.t, `shot at ${shotAt}`)
  ok('excerpt: no echo of it inside the window', echoes === 0)
}

// --- The shot rule: strength, validity, echo debounce
{
  const t = new AimTracker()
  const at = (ms: number, strength: number, flagged = false) => t.process(record(1, [0, 0], [0, 0], { strength, flagged }), ms)
  ok('shot rule: a strength-170 pull counts', at(1000, 170)?.shot !== null)
  const echo = at(1600, 168)
  ok('shot rule: a strong record 0.6 s later is an echo, not a shot', echo?.shot === null && echo.echo)
  ok('shot rule: a weak record (bolt) never counts', at(5000, 120)?.shot === null)
  ok('shot rule: a flagged strong record counts too', at(9000, 169, true)?.shot !== null)
  ok('shot rule: after 1.5 s a strong record is a new shot', at(11000, 170)?.shot !== null)
}

// --- Holds: the median before a pull, and the speed
{
  const buf = Array.from({ length: 200 }, (_, i) => ({ t: i * 10, ux: -37 + (i % 2) * 0.4, uy: 5 + ((i * 7) % 3) * 0.2 }))
  const h = holdBefore(buf, 1990)
  ok('hold: the median aim before the pull and a small wobble', h !== null && near(h.x, -36.8, 0.25) && near(h.y, 5.2, 0.3) && h.wobble < 0.5, JSON.stringify(h))
  ok('hold: too few samples in the window gives nothing', holdBefore(buf.filter((_, i) => i % 10 === 0), 1990) === null)
  const still = buf.map((p, i) => ({ ...p, ux: -37 + (i % 2) * 0.1, uy: 5 }))     // 0.1 units every 10 ms: 10 units a second
  ok('speed: a still aim is slow, a moving one fast', (aimSpeed(still) ?? 99) < 30 && (aimSpeed(buf.map((p, i) => ({ ...p, ux: i }))) ?? 0) > 90)
}

// --- The target map
{
  const five = [-30, -13, 0, 15, 46].map((x, i) => ({ x, y: [-1, -1, 0, 6, 22][i] }))
  const map = new TargetMap(five, 25)
  ok('map: every centre lands on its target (-50 .. 50 mm)', five.every((c, i) => near(map.apply(c.x, c.y).x, (i - 2) * 25) && near(map.apply(c.x, c.y).y, 0)))
  ok('map: halfway between neighbours lands halfway', near(map.apply(-6.5, 0).x, -12.5, 0.01) && near(map.apply(7.5, 3).x, 12.5, 0.01))
  ok('map: past Echo the last segment carries on at its own scale', near(map.apply(61, 22).x, 62.1, 0.2))
  ok('map: check rejects centres out of order or on top of each other', TargetMap.check([{ x: 0, y: 0 }, { x: -5, y: 0 }]) !== null && TargetMap.check([{ x: 0, y: 0 }, { x: 0.5, y: 0 }]) !== null && TargetMap.check(five) === null)
  const three = new TargetMap([{ x: -37, y: 0 }, { x: 0, y: 0 }, { x: 51, y: 0 }], 25, [0, 2, 4])
  ok('map: with anchors 0, 2, 4 the segments span two targets each', near(three.apply(-37, 0).x, -50) && near(three.apply(0, 0).x, 0) && near(three.apply(51, 0).x, 50) && near(three.apply(-18.5, 0).x, -25))
}

// --- Calibration: pulls, strays, the extra pull
{
  const set = CALIBRATION_PULLS
  const pull = (x: number, y = 0, wobble = 5): Pull => ({ x, y, wobble })
  ok('pulls: the default set is two each on Alpha, Charlie and Echo', set.join() === '0,0,2,2,4,4')
  const agree = [pull(-37), pull(-36)]
  ok('extra pull: a pair that agrees needs no third pull', !needsExtraPull(set, agree) && !needsExtraPull(set, [...agree, pull(0), pull(1)]))
  ok('extra pull: a pair more than 15 mm apart earns a third on Alpha', needsExtraPull(set, [pull(-37), pull(-10)]))
  ok('extra pull: Echo gets 25 mm of slack', !needsExtraPull(set, [pull(-37), pull(-36), pull(0), pull(1), pull(40), pull(60)]) && needsExtraPull(set, [pull(-37), pull(-36), pull(0), pull(1), pull(40), pull(70)]))

  const g = groupPulls([0, 0, 0, 2, 2, 4, 4, 4], [pull(-31), pull(-29), pull(-8), pull(0), pull(1), pull(47), pull(43), pull(49)])
  ok('groupPulls: a stray third pull is dropped and the rest averaged', g.results[0].dropped === 1 && near(g.results[0].x, -30) && g.shaky.length === 0)
  const shakyTwo = groupPulls([0, 0], [pull(-31, 0, 30), pull(-29)])
  ok('groupPulls: a very shaky pull among two cannot be dropped', shakyTwo.shaky.length === 1)
  const shakyThree = groupPulls([0, 0, 0], [pull(-31, 0, 30), pull(-29), pull(-30)])
  ok('groupPulls: among three it is dropped instead', shakyThree.shaky.length === 0 && shakyThree.results[0].dropped === 1)
}

// --- Calibration: a whole pass, with numbers from the 14:08 session (acceptable) and the 14:02 session (poor)
{
  const model = currentModel(null)
  const p = (x: number, y: number, wobble: number): Pull => ({ x, y, wobble })
  // Alpha pair 7.2 mm apart, Charlie pair 3.5, Echo pair 11.4 (the 14:08 session's repeat figures), positions -33 / 0 / 47.
  const pass = [p(-34.5, -4, 9), p(-31.7, -4, 9), p(0.4, 0, 5.8), p(-0.4, 0, 5.8), p(47, -17, 8.3), p(46.9, -17.4, 8.3)]
  const first = solveCalibration(CALIBRATION_PULLS, pass, null, model)
  ok('solve: a clean first pass is saved, Charlie is the zero', 'saved' in first && first.discarded === false && near(first.charlie.x, 0, 0.5))
  if ('saved' in first) {
    ok('solve: five centres, Alpha and Echo as measured, Bravo 60% of the way from Alpha', first.centres.length === 5 && near(first.centres[0].x, -33.1, 0.6) && near(first.centres[1].x, first.centres[0].x + 0.6 * (first.centres[2].x - first.centres[0].x), 0.01))
    ok('solve: a clean pass is rated good or acceptable, with its RMS in millimetres', first.quality.verdict !== 'poor' && first.quality.overall > 3 && first.quality.overall < 10, `${first.quality.verdict} ${first.quality.overall.toFixed(1)} mm`)
    ok('solve: the first pass is not compared with anything', first.quality.agreeRms === null && first.quality.rows.every((r) => r.diff === null))

    const earlier: SavedCalibration = first.saved
    // A second pass in the same session: Alpha's pair is 26 mm apart (poor), Charlie and Echo agree.
    const poorAlpha = [p(-20, -4, 8), p(-46, -4, 8), p(0.4, 0, 5.8), p(-0.4, 0, 5.8), p(47.2, -17, 8.3), p(46.7, -17, 8.3)]
    const second = solveCalibration(CALIBRATION_PULLS, poorAlpha, earlier, model)
    ok('solve: a poor Alpha keeps its earlier centre while Echo is averaged in', 'saved' in second && !second.discarded && second.kept.join() === 'Alpha' && near(second.saved.base[0].x, earlier.base[0].x, 0.001))
    // A pass where only Charlie is usable is set aside whole, but its Charlie still sets the zero.
    const wreck = [p(-15, 0, 9), p(-45, 0, 9), p(0, 0, 5), p(0, 0, 5), p(80, -40, 28), p(25, -10, 28)]   // Alpha 30 mm apart, Echo 55 apart: poor, but not grossly
    const third = solveCalibration(CALIBRATION_PULLS, wreck, earlier, model)
    ok('solve: with fewer than two usable targets the pass is set aside whole', 'saved' in third && third.discarded && third.saved.passes === earlier.passes && near(third.saved.base[1].x, 0) && near(third.saved.base[2].x, earlier.base[2].x, 0.001))
  }
  const rejected = solveCalibration(CALIBRATION_PULLS, [p(-30, 0, 40), p(-29, 0, 5), p(0, 0, 5), p(0, 0, 5), p(47, 0, 5), p(46, 0, 5)], null, model)
  ok('solve: a grossly shaky pair rejects the pass and names the target', 'rejected' in rejected && /Alpha/.test(rejected.rejected))
  const reversed = solveCalibration(CALIBRATION_PULLS, [p(40, 0, 5), p(41, 0, 5), p(0, 0, 5), p(0, 0, 5), p(-37, 0, 5), p(-36, 0, 5)], null, model)
  ok('solve: Alpha to the right of Echo is rejected', 'rejected' in reversed)

  // The 14:02 session: Alpha 9.8 / 18.8 mm apart, Echo 14.5 / 25.3 mm apart: poor.
  const bad = qualityOf(
    [{ target: 0, name: 'Alpha', x: -46, y: -7, wobble: 9.8, repeat: 18.8, dropped: 0 }, { target: 2, name: 'Charlie', x: 0, y: 0, wobble: 7.7, repeat: 3.4, dropped: 0 }, { target: 4, name: 'Echo', x: 50, y: -16, wobble: 14.5, repeat: 25.3, dropped: 0 }],
    [{ x: -46, y: -7 }, { x: 0, y: 0 }, { x: 50, y: -16 }], null, 1)
  ok('quality: the 14:02 numbers read as poor, overall about 15.6 mm', bad.verdict === 'poor' && near(bad.overall, 15.6, 0.7), `${bad.verdict} ${bad.overall.toFixed(1)}`)
}

// --- The model: Bravo and Delta
{
  const m = currentModel(null)
  ok('model: defaults are 0.60 and 0.36, version 2', near(m.bravo, 0.6) && near(m.delta, 0.36) && m.v === 2 && m.n === 0)
  ok('model: an older saved model is replaced by the defaults', near(currentModel({ v: 1, bravo: 0.43, delta: 0.335, n: 3 }).bravo, MODEL_DEFAULT.bravo))
  const centres = deriveCentres([0, 2, 4], [{ x: -40, y: 0 }, { x: 0, y: 0 }, { x: 50, y: -10 }], m)
  ok('model: Bravo and Delta are placed between their neighbours', near(centres[1].x, -16) && near(centres[3].x, 18) && near(centres[3].y, -3.6))
  const refined = refineModel(m, 0.66, 0.34, 0.5)
  ok('model: a bout observation moves it a little (the prior counts as four)', refined.bravo > m.bravo && refined.bravo < 0.62 && refined.n === 0.5)
  ok('model: an observation far from the model changes nothing', refineModel(m, 0.95, 0.36) === m && refineModel(m, 0.1, 0.36) === m)
  // The 14:20 session's first bout, in the sensor frame: Alpha -41.4, Bravo -13.8, Charlie 0.3, Delta 19.1, Echo 55.8, against anchors -37.3 / 0 / 51.
  const obs = observeBout([-41.41, -13.82, 0.26, 19.14, 55.81], [-37.3, 0, 51])
  ok('bout: an ordered bout shows Bravo at 0.63 and Delta at 0.38 of the way', obs !== null && near(obs.obsB, 0.633, 0.02) && near(obs.obsD, 0.375, 0.02), JSON.stringify(obs))
  ok('bout: fired from Echo to Alpha reads the same', near(observeBout([55.81, 19.14, 0.26, -13.82, -41.41], [-37.3, 0, 51])?.obsB ?? 0, 0.633, 0.02))
  ok('bout: out of order, or too bunched, says nothing', observeBout([-41, 0, -13, 19, 55], [-37, 0, 51]) === null && observeBout([-4, -3, -2, 2, 3], [-3, 0, 3]) === null)
}

// --- Scoring: disc sizes at the 5 m scale
{
  ok('score: the standing disc is 11.5 mm and 5.75 mm from the centre is a hit', scoreShot(5.7, 0, 'standing', { edgeCounts: false }).hit && !scoreShot(5.8, 0, 'standing', { edgeCounts: false }).hit)
  ok('score: the prone disc is 4.5 mm', scoreShot(2.2, 0, 'prone', { edgeCounts: false }).hit && !scoreShot(2.3, 0, 'prone', { edgeCounts: false }).hit)
  ok('score: edge counts adds half a bullet (0.28 mm)', scoreShot(6.0, 0, 'standing', { edgeCounts: true }).hit && !scoreShot(6.1, 0, 'standing', { edgeCounts: true }).hit)
  ok('score: the practice zone widens every disc', scoreShot(10, 0, 'standing', { edgeCounts: false, practice: 5 }).hit && !scoreShot(10, 0, 'standing', { edgeCounts: false }).hit)
  ok('score: the nearest target is found along the row', [-50, -25, 0, 25, 50].map((x) => nearestTarget(x + 3, 0)).join() === '0,1,2,3,4' && scoreShot(24.5, 0.5, 'standing').target === 3)
}

// --- Route: straightening and the legs of a bout
{
  const wiggly = Array.from({ length: 101 }, (_, i) => ({ x: i * 0.5 + Math.sin(i) * 0.8, y: Math.cos(i * 1.3) * 0.8 }))
  const turn = [...wiggly, ...Array.from({ length: 60 }, (_, i) => ({ x: 50 + Math.sin(i) * 0.8, y: (i + 1) * 0.5 + Math.cos(i) * 0.8 }))]
  ok('simplify: a noisy path with one turn becomes three points', simplify(turn, 3).length === 3)
  const track: TrackRow[] = turn.map((q, i) => [i * 40, q.x, q.y, i < 101 ? 0 : 1])
  const legs = legStats(track)
  ok('legs: time, distance travelled and straight distance per leg', legs.size === 2 && near(legs.get(0)?.ms ?? 0, 4000, 1) && near(legs.get(0)?.straight ?? 0, 49.6, 1) && (legs.get(1)?.path ?? 0) > 25)
}

// --- Where the sensor trainer is offered: computers with WebUSB on a secure page, and nowhere else
{
  const desktop = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120', mobileHint: false, hasUsb: true, secure: true, width: 1440, finePointer: true }
  ok('support: Chrome on a desktop is offered the sensor trainer', judgeSupport(desktop).ok)
  ok('support: an iPhone is not (and says why)', judgeSupport({ ...desktop, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)', mobileHint: undefined, finePointer: false }).reason === 'not-a-computer')
  ok('support: an Android phone is not, even in Chrome', judgeSupport({ ...desktop, userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile', mobileHint: true }).reason === 'not-a-computer')
  ok('support: a computer without WebUSB (Safari, Firefox) is not', judgeSupport({ ...desktop, hasUsb: false }).reason === 'no-webusb')
  ok('support: a plain-http page on the network is not', judgeSupport({ ...desktop, secure: false }).reason === 'insecure-page')
  ok('support: a narrow window is not', judgeSupport({ ...desktop, width: 700 }).reason === 'narrow-screen')
}

// --- The camera trainer: the board's text lines become the same shots as the optical sensor's
{
  const c = new CameraSession('prone')
  c.receive('c,0,0,5\n', 0)
  ok('camera: calibrating asks for Alpha first, five to take', c.guide?.current === 0 && Object.keys(c.guide.total).length === 5 && !c.calibrated)
  c.receive('c,1,1', 100); c.receive(',5\r\n', 110)
  ok('camera: a line split in two is read once whole', c.guide?.current === 1 && c.guide.taken[0] === 1 && c.note === 'Got Alpha.')
  c.receive('@z,12,5,,0\n', 200)
  ok('camera: a finished calibration, with the USB mark, is read', c.calibrated && c.guide === null && c.note.includes('12 mm'))
  for (let i = 0; i < 20; i++) c.receive(`a,${250 + i},-30\n`, 1000 + i * 100)
  ok('camera: 50 m millimetres, y down, become 5 m millimetres, y up', near(c.aim!.x, 26.9) && near(c.aim!.y, 3))
  c.receive('t,7,260,40,23,15\n', 2900 + REPORT_DELAY_MS)
  const shot = c.shots()[0]
  ok('camera: a shot is numbered from 1, placed, and scored against its target', shot.n === 1 && shot.x === 26 && shot.y === -4 && shot.target === 3 && !shot.hit, JSON.stringify([shot.n, shot.x, shot.y, shot.target, shot.hit]))
  ok('camera: the shot is timed when it was fired, not when it arrived', shot.t === 2900)
  ok("camera: steadiness is the board's own figure", shot.hold === 2.3)
  c.receive('t,7,260,40,23,15\n', 9000)
  ok('camera: a shot sent again after a reconnect is not counted twice', c.marks.length === 1)
  c.receive('a,0,0\n', 4000); c.receive('t,8,5,-5,10,5\n', 4000 + REPORT_DELAY_MS)
  ok('camera: a dead-centre shot is a hit on Charlie', c.marks[1].hit && c.shots()[1].target === 2 && c.hits === 1)
  c.receive('w,30,0,41\n', 5000)
  ok('camera: losing sight of the sheet hides the aim', !c.inView && c.aim === null && c.brightness === 41)
  c.receive('a,banana\nhello from the board\nc,2,0,1\n', 6000)
  ok('camera: other text is ignored, and a quick zero asks for Charlie alone', c.guide?.current === 2 && Object.keys(c.guide!.total).length === 1)
}

// --- Zeroing from the shots: no calibration, the sights' place in the camera's view is found from where shots land
{
  // A shooter aiming at discs in turn with a camera that is well out: (offX, offY) mm at 50 m on the board's y-down sheet.
  let seed = 1
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const gauss = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random())
  const shoot = (discs: number[], sigma: number, offX = 1400, offY = -900, roll = () => 0, position: 'prone' | 'standing' = 'standing') => {
    const c = new CameraSession(position)
    c.receive('z,0,0,,0\n', 0)
    const truth: { x: number; y: number }[] = []
    discs.forEach((k, i) => {
      const x = (k - 2) * 250 + sigma * gauss(), y = sigma * gauss()           // where the sights really were, 50 m mm
      const turn = roll()                                                      // degrees; the shift turns with the camera
      const r = (turn * Math.PI) / 180
      truth.push({ x: x / 10, y: -y / 10 })
      c.receive(`t,${i + 1},${Math.round(x + offX * Math.cos(r) - offY * Math.sin(r))},${Math.round(y + offX * Math.sin(r) + offY * Math.cos(r))},30,60,${Math.round(turn * 10)}\n`, 3000 * (i + 1))
    })
    // How far out the zero is, mm at 50 m: the typical gap between where shots are put and where they really were.
    const out = c.marks.map((m, i) => Math.hypot(m.x - truth[i].x, m.y - truth[i].y) * 10).sort((p, q) => p - q)[Math.floor(discs.length / 2)]
    return { c, out, truth }
  }
  const AE = [0, 1, 2, 3, 4], EA = [4, 3, 2, 1, 0]
  const exact = shoot(AE, 0)
  ok('zero: 1.4 m right and 0.9 m high is found from five shots', exact.out < 1 && !exact.c.zeroing && exact.c.hits === 5, String(exact.out))
  ok('zero: shooting Echo to Alpha works without setting anything', shoot(EA, 0).out < 1 && shoot(EA, 0).c.marks[0].x > 0)
  ok('zero: a shot the trainer missed does not move the discs along', shoot([0, 2, 3, 4], 0).out < 1 && shoot([...AE.slice(0, 1), 2, 3, 4, ...AE, ...AE, ...AE], 25).out < 25)
  ok('zero: a camera turned differently each shot is allowed for', shoot([...AE, ...AE], 0, 1400, -900, () => 4 * gauss()).out < 2)
  const four = shoot([0, 1, 2, 3], 20)
  ok('zero: four shots are still zeroing', four.c.zeroing)
  const nine = shoot([...AE, 0, 1, 2, 3], 40), ten = shoot([...AE, ...AE], 40)
  ok('zero: standing, it is set at ten shots, not before', nine.c.settling && !ten.c.settling && !shoot(AE, 10, 1400, -900, () => 0, 'prone').c.settling)
  const long = shoot([...AE, ...AE, ...AE, ...AE], 80)
  const before = long.c.marks.slice(0, 10).map((m) => `${m.x.toFixed(3)},${m.y.toFixed(3)},${m.hit}`)
  for (let i = 0; i < 15; i++) long.c.receive(`t,${21 + i},${(i % 5 - 2) * 250 + 1400 + 90},${-900 + i},30,60,0\n`, 100000 + i * 3000)
  ok('zero: once set, later shots never move or re-score earlier ones', long.c.marks.slice(0, 10).map((m) => `${m.x.toFixed(3)},${m.y.toFixed(3)},${m.hit}`).join() === before.join())
  ok('zero: steady shooting raises no alarm', !ten.c.moved && !shoot([...AE, ...AE, ...AE, ...AE], 80).c.moved)
  const bumped = shoot([...AE, ...AE], 20)
  for (let i = 0; i < 5; i++) bumped.c.receive(`t,${11 + i},${(i - 2) * 250 + 1400 + 200},${-900 + 150},30,60,0\n`, 100000 + i * 3000)
  ok('zero: a camera that shifts 25 cm is noticed within five shots', bumped.c.moved)
  ok('zero: every shot is marked as zeroed this way', exact.c.shots().every((s) => s.camera!.selfZeroed))
  {
    const c = new CameraSession('prone')
    c.receive('z,20,5,,0\n', 0); c.receive('t,1,250,0,3,6\n', 1000); c.receive('z,0,0,,0\n', 2000)
    ok('zero: after a calibration the positions are taken as they are, also after a reconnect', c.absolute && !c.zeroing && c.marks[0].x === 25 && c.shots()[0].camera!.selfZeroed === undefined)
  }
  const offRow = shoot([...AE, ...AE], 20, 1400, -900, () => 0, 'prone')
  ok('zero: a group is never coached as off to one side without a calibration', focusOf(offRow.c.shots(), 'prone')?.fault !== 'alignment' && !strengths(offRow.c.shots(), 'prone').some((s) => s.includes('centred')))
  const stats = [{ id: 'a', workoutId: 'w', startedAt: '2026-12-01T10:00:00Z', position: 'standing' as const, minutes: 5, shots: exact.c.shots() }]
  ok('zero: sessions zeroed this way stay out of hit rates', scoredSessions(stats).length === 0)

  // How good is it? The typical error of the zero over many simulated strings, mm at 50 m.
  const table: string[] = []
  const worst: Record<string, number> = {}
  for (const [name, sigma] of [['prone (20 mm scatter)', 20], ['standing (80 mm)', 80], ['rough standing (120 mm)', 120]] as const) {
    for (const count of [5, 10]) {
      seed = 7
      const errors = Array.from({ length: 200 }, (_, run) => shoot(Array.from({ length: count }, (_, i) => (run % 2 ? EA : AE)[i % 5]), sigma, 1400 - run * 13, -900 + run * 9).out).sort((p, q) => p - q)
      table.push(`      ${name}, ${count} shots: typical ${Math.round(errors[100])} mm, 1 in 10 worse than ${Math.round(errors[180])} mm`)
      worst[`${sigma}/${count}`] = errors[180]
    }
  }
  console.log(table.join('\n'))
  ok('zero: prone it is good to 25 mm from five shots, nine times in ten', worst['20/5'] < 25, String(worst['20/5']))
  ok('zero: standing needs more shots: within 100 mm from five and 70 mm from ten, nine times in ten', worst['80/5'] < 100 && worst['80/10'] < 70, JSON.stringify(worst))
  // The warning that the camera has shifted: how often it cries wolf over twenty steady shots, and how often it sees 25 cm.
  seed = 11
  const alarm = (position: 'prone' | 'standing', sigma: number, shift: number) => Array.from({ length: 200 }, () => {
    const s = shoot([...AE, ...AE, ...AE], sigma, 1400, -900, () => 0, position)
    for (let i = 0; i < 5; i++) s.c.receive(`t,${16 + i},${Math.round((i - 2) * 250 + sigma * gauss() + 1400 + shift)},${Math.round(sigma * gauss() - 900)},30,60,0\n`, 100000 + i * 3000)
    return s.c.moved
  }).filter(Boolean).length / 2
  const rates = { proneFalse: alarm('prone', 20, 0), proneSeen: alarm('prone', 20, 250), standingFalse: alarm('standing', 80, 0), standingSeen: alarm('standing', 80, 250) }
  console.log('      camera-moved warning, % of sessions:', JSON.stringify(rates))
  ok('zero: the moved warning rarely cries wolf and usually sees a real shift', rates.proneFalse < 5 && rates.standingFalse < 10 && rates.proneSeen > 90 && rates.standingSeen > 70, JSON.stringify(rates))

  // A case tipping on the muzzle: a string that really happened, 29 December, as the board sent it.
  const tipped = [[-522, -82], [-297, -70], [16, -141], [183, -148], [423, -265], [-479, -367], [-355, -531], [270, -715], [354, -1109], [598, -1627]]
  const creptAt = (position: 'prone' | 'standing') => {
    const c = new CameraSession(position)
    c.receive('z,0,0,,0\n', 0)
    for (let i = 0; i < tipped.length; i++) {
      c.receive(`t,${20 + i},${tipped[i][0]},${tipped[i][1]},30,200,-945\n`, 5000 * (i + 1))
      if (c.creep) return `${c.creep} at ${i + 1}`
    }
    return 'never'
  }
  ok('creep: the string that happened is called, high, by the seventh shot', /^high at [67]$/.test(creptAt('prone')) && /^high at [67]$/.test(creptAt('standing')), `${creptAt('prone')}, ${creptAt('standing')}`)
  seed = 23
  const creeping = (position: 'prone' | 'standing', sigma: number, dx: number, dy: number, count: number) => Array.from({ length: 200 }, () => {
    const s = shoot(Array.from({ length: count }, () => 0).map((_, i) => AE[i % 5]), sigma, 1400, -900, () => 0, position)
    if (!dx && !dy) return s.c.creep
    const c = new CameraSession(position)
    c.receive('z,0,0,,0\n', 0)
    for (let i = 0; i < count; i++) c.receive(`t,${i + 1},${Math.round((AE[i % 5] - 2) * 250 + sigma * gauss() + 1400 + dx * i)},${Math.round(sigma * gauss() - 900 + dy * i)},30,60,0\n`, 3000 * (i + 1))
    return c.creep
  })
  const share = (v: (string | null)[], want: string | null) => v.filter((x) => (want ? x === want : x !== null)).length / 2
  const creepRates = {
    proneFalse: share(creeping('prone', 20, 0, 0, 30), null), standingFalse: share(creeping('standing', 80, 0, 0, 30), null),
    proneDown: share(creeping('prone', 20, 0, 40, 15), 'low'), standingUp: share(creeping('standing', 80, 0, -80, 15), 'high'),
  }
  console.log('      camera-creeping warning, % of sessions:', JSON.stringify(creepRates))
  ok('creep: steady shooting is rarely called, and a case tipping either way mostly is', creepRates.proneFalse < 3 && creepRates.standingFalse < 5 && creepRates.proneDown > 95 && creepRates.standingUp > 85, JSON.stringify(creepRates))
}

// --- What the camera sees: its picture and the dots in it
{
  // The sheet seen turned 90 degrees, at 0.11 pixels to the millimetre, its middle at (160, 120).
  const seen = LAYOUT.map((p) => ({ x: 160 - p.y * 0.11, y: 120 + p.x * 0.11 }))
  const line = `v,1700,1100,1,${seen.map((p) => `${Math.round(p.x * 10)},${Math.round(p.y * 10)}`).join(',')};/9j/abc=`
  const c = new CameraSession('prone')
  c.receive(`@${line}\n`, 500)
  ok('view: a picture line is read, and kept out of the log', c.view?.found === true && c.view.dots.length === 5 && c.view.sights?.x === 170 && c.log.length === 0)
  const fit = sheetToPicture(c.view!.dots)!
  const charlie = fit.at({ x: 0, y: 0 }), echo = fit.at({ x: 46.6, y: 0 })
  ok('view: the discs are placed from the dots, however the camera is turned', Math.abs(charlie.x - 160) < 0.2 && Math.abs(charlie.y - 120) < 0.2 && Math.abs(echo.x - 160) < 0.2 && Math.abs(echo.y - 125.1) < 0.2, JSON.stringify([charlie, echo]))
  // Dots exactly as the board reported them on the rifle, 2026-12-29.
  const real = [[243.3, 88.8], [243, 107], [242, 161.9], [199.9, 88.3], [198.7, 161.7]].map(([x, y]) => ({ x, y }))
  ok('view: the sheet seen sideways is turned back a quarter', quarterTurn(real) === 1 && quarterTurn(c.view!.dots) === 1 && quarterTurn(LAYOUT) === 0 && quarterTurn(LAYOUT.map((p) => ({ x: p.y, y: -p.x }))) === 3)
  c.receive('@v,-1,-1,0,50,60;/9j/abc=\n', 900)
  ok('view: without all five the spots are still shown', c.view?.found === false && c.view.dots.length === 1 && c.view.sights === null)
  ok('view: a broken line is left alone', parseFrame('v,1,2', 0) === null && parseFrame('v,1,2,1;<script>', 0) === null)
  c.receive('m,0\n', 950)
  const failed = c.note
  c.receive('m,1\n', 960)
  ok('view: centring says whether it found the sheet', failed.startsWith('Could not centre') && c.note === 'View centred on the sheet.')
  c.receive('c,2,0,1\nm,0\n', 970)
  const waiting = c.guide !== null
  c.receive('m,1\n', 980)
  ok('view: centring during a calibration ends it, so zeroing can be asked for again', waiting && c.guide === null && c.note.includes('Quick zero'))
  c.log.length = 0
  c.receive('z,0,0,,0\nt,1,0,0,3,6\n', 1000)
  ok('view: everything else is logged with its time', c.log.length === 2 && c.log[1] === '1000 t,1,0,0,3,6')
}

// --- The cable recovers by itself: from a hiccup, from silence, and from the board going away and coming back
{
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
  const enc = new TextEncoder()
  const made: { say: (s: string) => void; fail: () => void; written: string; opened: number; closed: number; gone: boolean }[] = []
  const fakePort = () => {
    let feed: ReadableStreamDefaultController<Uint8Array> | null = null
    const state = { say: (s: string) => feed?.enqueue(enc.encode(s)), fail: () => { const f = feed; fresh(); f?.error(new Error('overrun')) }, written: '', opened: 0, closed: 0, gone: false }
    let readable: ReadableStream<Uint8Array> | null = null
    const fresh = () => { readable = new ReadableStream<Uint8Array>({ start: (c) => { feed = c } }) }
    made.push(state)
    return {
      get readable() { return readable },
      writable: new WritableStream<Uint8Array>({ write: (b) => { state.written += new TextDecoder().decode(b) } }),
      open: async () => { if (state.gone) throw new Error('gone'); state.opened++; fresh() },
      close: async () => { state.closed++ },
      setSignals: async () => {},
    }
  }
  const first = fakePort()
  let ports = [first]
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serial: { requestPort: async () => first, getPorts: async () => ports } } })
  let heard = ''
  const states: string[] = []
  const link = openLink('usb', { text: (s) => { heard += s }, state: (s) => { states.push(s) } }, 300)
  await link.connect()
  made[0].say('a,1,1\n'); await wait(30)
  made[0].fail(); await wait(80); made[0].say('a,2,2\n'); await wait(30)
  ok('usb: a hiccup on the cable does not stop it listening', heard.includes('a,2,2') && !states.includes('lost'))
  made[0].gone = true; ports = []; await wait(500)
  ok('usb: silence is noticed and reported', states.at(-1) === 'lost', states.join())
  const second = fakePort()
  ports = [second]
  await wait(500)
  made[1].say('a,3,3\n'); await wait(40)
  ok('usb: the board coming back is picked up without a click', states.at(-1) === 'connected' && heard.includes('a,3,3'), states.join())
  ok('usb: and asked to resend, never to start over', made[1].written.startsWith('g') && !made[1].written.includes('n'))
  await link.close()
  ok('usb: closing stops it trying', states.at(-1) === 'closed')
}

// --- What is said and heard: for an athlete whose eyes are on the sights
{
  const f = { n: 3, hit: false, dx: -60, dy: -50, dist: 78, hold: 10, jump: 5, jumpWay: 'right', follow: 8, onTarget: 900, selfZeroed: true }
  const set = { settling: false, needed: 10 }, zeroing = { settling: true, needed: 10 }
  const miss = spokenShot(f, 'prone', set), hit = spokenShot({ ...f, hit: true, jump: 40 }, 'prone', set), clean = spokenShot({ ...f, hit: true }, 'prone', set)
  ok('sound: a miss is said, with the way it went, and no bell', !miss.ding && miss.words === 'Miss, low left', JSON.stringify(miss))
  ok('sound: a hit rings the bell instead of saying so, with anything to fix after', clean.ding && clean.words === '' && hit.ding && hit.words === 'jumped right', JSON.stringify([clean, hit]))
  const early = spokenShot({ ...f, hit: true }, 'standing', zeroing)
  ok('sound: while zeroing it counts, and claims no result', !early.ding && early.words === '3 of 10')
  ok('sound: the tone rises towards the middle and is silent far out', toneFor(0, 22)! > toneFor(21, 22)! && toneFor(23, 22)! < toneFor(21, 22)! && toneFor(23, 22)! > toneFor(60, 22)! && toneFor(70, 22) === null)
}

// --- A clean, which gets the confetti
{
  const run = (targets: number[], missed = -1) => targets.map((target, i) => ({ target, hit: i !== missed }))
  ok('clean: Alpha to Echo and Echo to Alpha, all hit', cleaned(run([0, 1, 2, 3, 4])) && cleaned(run([4, 3, 2, 1, 0])) && cleaned(run([2, 0, 1, 2, 3, 4])))
  ok('clean: not with a miss, out of order, a disc twice, or fewer than five', !cleaned(run([0, 1, 2, 3, 4], 2)) && !cleaned(run([0, 2, 1, 3, 4])) && !cleaned(run([0, 1, 2, 2, 3])) && !cleaned(run([0, 1, 2, 3])))
}

// --- Coaching from camera shots
{
  // Five prone shots on Charlie. path(dx, jump): the aim sits dx mm (at 50 m) right of centre, then jumps as it breaks.
  const shoot = (dx: number, jump: number, hold = 6, follow = 8, first = 1) => {
    const c = new CameraSession('prone')
    c.receive('z,5,5,,0\n', 0)
    for (let k = 0; k < 5; k++) {
      const n = first + k, x = dx + (k % 2)
      const path: string[] = []
      for (let ms = -990; ms <= 495; ms += 33) path.push(`${ms},${ms < -20 ? x : x + jump},0`)
      c.receive(`t,${n},${x + jump},0,${hold},${follow}\np,${n},${path.join(';')}\n`, 2000 + k * 5000)
    }
    return c.shots()
  }
  const clean = shoot(0, 0)
  ok('coach: the path is kept and measured', clean[0].camera!.trace.length > 40 && clean[0].camera!.jump! < 0.1 && clean[0].camera!.onTarget! >= 900, JSON.stringify([clean[0].camera!.jump, clean[0].camera!.onTarget]))
  ok('coach: clean shots get no focus, and are told what is going well', focusOf(clean, 'prone') === null && strengths(clean, 'prone').length === 2 && shotCue(facts(clean[0]), 'prone').tone === 'good')
  const jerked = shoot(0, 30)
  ok('coach: a jump at the trigger is named, with its direction', shotCue(facts(jerked[0]), 'prone').title === 'Moved right as the trigger broke', shotCue(facts(jerked[0]), 'prone').title)
  ok('coach: and becomes the thing to work on', focusOf(jerked, 'prone')?.fault === 'release' && focusOf(jerked, 'prone')?.drillId === 'plateau-trigger')
  const off = shoot(35, 0)
  ok('coach: calm shots all off to one side point at alignment, not the trigger or the sights', focusOf(off, 'prone')?.fault === 'alignment' && focusOf(off, 'prone')!.meaning.includes('not the sight setting'))
  ok('coach: a moving hold is named', focusOf(shoot(0, 0, 40), 'prone')?.fault === 'hold')
  ok('coach: four shots are too few for a pattern', focusOf(jerked.slice(0, 4), 'prone') === null)
  const last = { id: 'a', workoutId: 'w', startedAt: '2026-12-01T10:00:00Z', position: 'prone' as const, minutes: 5, shots: jerked }
  ok('coach: the next session says whether it moved', followUp(clean, last)?.better === true && followUp(jerked, last)?.better === null)
}

console.log(failures === 0 ? '\nAll sensor checks passed.' : `\n${failures} sensor check(s) failed.`)
if (failures > 0) process.exit(1)
