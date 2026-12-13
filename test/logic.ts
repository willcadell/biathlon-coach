// Checks for the parts that have to be right: the target-plane maths, the
// metrics built on it, and the rules that turn those metrics into advice.
//
// Run with `npm test`.

import {
  bullsToShots, computeMetrics, groupEllipse, degreesFromVertical, toTargetPlane,
  ellipseBoundingBox, outerRingCrop, fromCropFraction, fromCropWidthFraction,
} from '../src/lib/geometry.ts'
import { analyse, analyseSingleBout } from '../src/lib/diagnostics.ts'
import { DRILLS, recommend } from '../src/lib/training.ts'
import { scoreShot, scoreBout, ringRadii } from '../src/lib/scoring.ts'
import { ENTRIES, FINDING_LIBRARY, FOCUS_LABEL, SOURCES, entriesForFinding, entriesForPhase, formatReference, shortCitation, sourceById } from '../src/lib/library.ts'
import { legsOf, rowsFromLegs, sensorAsBouts, sensorBouts, sensorLine, sensorShotsFrom, sensorSummary } from '../src/lib/sensorStats.ts'
import { analyseMetal, metalWindow } from '../src/lib/metalAdvice.ts'
import { SEASON_PHASE_LABEL, seasonPhase, type SeasonPhase } from '../src/lib/seasonPhase.ts'
import { METAL_TARGETS, hitCount, metalStats, missCount, shotOrder, targetStats } from '../src/lib/metal.ts'
import { DEFAULT_SETTINGS, faceById, type Finding, scoringContext, settingsContext, type Bout, type Bull, type MetalBout, type MetalTarget, type Position, type Settings, type Shot, type Workout } from '../src/lib/types.ts'
import { ofWorkouts } from '../src/lib/scope.ts'
import { buildCoachContext, localDate } from '../src/lib/coachContext.ts'
import { applyDismissals, canArchive, goalAchievedText, evaluateGoal, evaluateProgramGoal, goalStatusText, goalsFor, goalTitle, needsCelebration, newlyAchieved, type Goal } from '../src/lib/goalProgress.ts'
import { locateBlack, type PixelBuffer } from '../src/lib/blackLocator.ts'
import { ACROSS_STAGES, acrossScore, clock, scoreNationalTest, stageSecondsFromTaps, standardFor, testBouts, testParts } from '../src/lib/nationalTest.ts'
import type { NationalTestStage } from '../src/lib/types.ts'
import { formatRangeTime, fromLocalInput, rangeTimeNote, toLocalInput } from '../src/lib/time.ts'
import { timeline } from '../src/lib/metal.ts'
import { enqueue, scrub, type AppEvent } from '../src/lib/telemetryCore.ts'
import { ARTICLES, ARTICLE_TAGS, articlesFrom, issueLabel, newArticles } from '../src/lib/articles.ts'
import { courseKmFor, formatKm, formatLaps, lapKm, parseKm, pastStageTime, raceLaps, shiftStageTimes } from '../src/lib/race.ts'
import { PX_PER_MM, STRIDE, findPeaks, modelInput, onTarget, peakToPhoto, planeToPhoto, viewFor, normalise } from '../src/lib/holeModelCore.ts'
import { toTargetPlane } from '../src/lib/geometry.ts'
import { comboRounds, postedBouts, postedHeadline, singleCombo, summariseMetal, summariseRace } from '../src/lib/metalSummary.ts'
import { IDLE_TIMER, elapsedMs, formatClock, minutesToLog, pauseTimer, startTimer } from '../src/lib/dryfireTimer.ts'
import { formatMinutes, sessionsPerWeek, suggestWeek } from '../src/lib/weeklyPlan.ts'
import { precisionWindow } from '../src/lib/advice.ts'
import { BOUT_TAGS, checkinText, cleanCheckin, cleanTags, tagsText } from '../src/lib/sessionFeel.ts'
import { assessFinding, planWithFeedback, type FeedbackEvent } from '../src/lib/feedbackRules.ts'
import { DIFFERENTIALS, alternativesFor, checkFor } from '../src/lib/differentials.ts'
import { PRECISION_30_30, VOLUME_PRONE_COMBOS, VOLUME_STANDING_COMBOS, comboIdFor, pendingAsShot, stepLabel, stepsDone, stepsFromEntries, summariseSteps, templateProgress, templateSessionName, testScoreText } from '../src/lib/templates.ts'

const CTX = settingsContext(DEFAULT_SETTINGS)

let failures = 0
const ok = (label: string, cond: boolean, extra = '') => {
  if (!cond) failures += 1
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? '  ' + extra : ''}`)
}

// --- Calibration: a head-on 45 mm mark, hole one radius to the right.
const flat: Bull = { id: 'b', centre: { x: 0.5, y: 0.5 }, semiMajor: 0.1, semiMinor: 0.1, rotationDeg: 0, holes: [] }
const right = toTargetPlane({ x: 0.6, y: 0.5 }, flat, 45)
ok('scale: one semi-major right = 22.5 mm right', Math.abs(right.x - 22.5) < 0.01 && Math.abs(right.y) < 0.01, JSON.stringify(right))
const up = toTargetPlane({ x: 0.5, y: 0.4 }, flat, 45)
ok('y flips: higher in image = +y', up.y > 22.4 && up.y < 22.6, JSON.stringify(up))

// --- Perspective: mark squashed vertically by 2x should double vertical offsets.
const squashed: Bull = { ...flat, semiMinor: 0.05, rotationDeg: 0 }
const sq = toTargetPlane({ x: 0.5, y: 0.45 }, squashed, 45)
ok('deskew: squashed axis stretched back', Math.abs(sq.y - 22.5) < 0.01, JSON.stringify(sq))

// --- One unit system: both axes are fractions of the image WIDTH.
// A hole the same number of pixels right and below the centre must come out
// the same number of millimetres away. When y was a fraction of HEIGHT instead,
// a 4:3 photo inflated every vertical distance by a third and manufactured
// vertical stringing out of a round group.
const square: Bull = { id: 'b', centre: { x: 0.5, y: 0.375 }, semiMajor: 0.1, semiMinor: 0.1, rotationDeg: 0, holes: [] }
const acrossPx = toTargetPlane({ x: 0.6, y: 0.375 }, square, 45)
const downPx = toTargetPlane({ x: 0.5, y: 0.475 }, square, 45)
ok('equal pixel offsets give equal millimetres on a 4:3 photo',
   Math.abs(Math.abs(acrossPx.x) - Math.abs(downPx.y)) < 1e-9,
   `right=${acrossPx.x.toFixed(3)} down=${downPx.y.toFixed(3)}`)

// --- Group ellipse orientation.
const vertical = [{ x: 0, y: -20 }, { x: 1, y: -10 }, { x: -1, y: 0 }, { x: 0, y: 10 }, { x: 1, y: 20 }]
const ve = groupEllipse(vertical)
ok('vertical string detected', ve.aspect > 3 && degreesFromVertical(ve.angleDeg) < 10, `aspect=${ve.aspect.toFixed(1)} fromVert=${degreesFromVertical(ve.angleDeg).toFixed(1)}`)
const horizontal = vertical.map((p) => ({ x: p.y, y: p.x }))
const he = groupEllipse(horizontal)
ok('horizontal string detected', he.aspect > 3 && degreesFromVertical(he.angleDeg) > 80, `fromVert=${degreesFromVertical(he.angleDeg).toFixed(1)}`)

// --- Metrics on a known group.
const mk = (pts: {x:number;y:number}[]): Shot[] => pts.map((mm, i) => ({ order: i + 1, mm, bullId: 'b' }))
const tight = mk([{x:14,y:14},{x:16,y:14},{x:15,y:16},{x:14,y:15},{x:16,y:16}])
const m = computeMetrics(tight, 'prone', CTX)
ok('mpi right and high', m.mpi.x > 14 && m.mpi.y > 14)
ok('correction points down-left', m.correction.verticalDir === 'down' && m.correction.horizontalDir === 'left',
   `${m.correction.vertical} down, ${m.correction.horizontal} left`)
ok('tight group: hitsIfZeroed beats hits', m.hitsIfZeroed === 5 && m.hits < 5, `hits=${m.hits} ifZeroed=${m.hitsIfZeroed}`)

// --- Flier.
const withFlier = mk([{x:0,y:0},{x:2,y:1},{x:-1,y:2},{x:1,y:-2},{x:40,y:35}])
ok('flier found at index 4', computeMetrics(withFlier, 'prone', CTX).flierIndex === 4)
ok('no flier in an even group', computeMetrics(tight, 'prone', CTX).flierIndex === null)

// --- Splitters: prone hit zone is 45 mm across (radius 22.5), .22 bullet
// radius 2.8 mm, so a hole is a splitter from 19.7 to 25.3 mm out.
const edge = mk([{x:0,y:0},{x:20,y:0},{x:22.5,y:0},{x:25,y:0},{x:30,y:0}])
const em = computeMetrics(edge, 'prone', CTX)
ok('dead centre is not a splitter', em.splitters[0] === false)
ok('just inside the hit zone is a splitter', em.splitters[1] === true)
ok('exactly on the hit-zone edge is a splitter', em.splitters[2] === true)
ok('just outside the hit zone is a splitter', em.splitters[3] === true)
ok('well outside the hit zone is a clean miss, not a splitter', em.splitters[4] === false)
ok('splitterShots counts them', em.splitterShots === 3, String(em.splitterShots))

// The same edge, on the much larger standing hit zone (115 mm, radius 57.5),
// should not falsely flag as splitters — position-aware, not a flat distance.
const standingEdge = mk([{x:22.5,y:0}])
ok('splitter check is position-aware', computeMetrics(standingEdge, 'standing', CTX).splitters[0] === false)

// --- Multi-bull overlay: five bulls, one shot each, all 5 mm right of their own centre.
const bulls: Bull[] = [0,1,2,3,4].map((i) => ({
  id: `b${i}`, centre: { x: 0.15 + i * 0.17, y: 0.5 }, semiMajor: 0.05, semiMinor: 0.05, rotationDeg: 0,
  holes: [{ x: 0.15 + i * 0.17 + 0.05, y: 0.5 }],
}))
const overlay = bullsToShots(bulls, 45)
ok('five bulls compose into a five-shot group', overlay.length === 5 && overlay.every((s) => Math.abs(s.mm.x - 22.5) < 0.01))

// --- Ring scoring on the ISSF 50 m rifle face.
// Ten ring 10.4 mm across (radius 5.2), rings every 8 mm, .22 hole 5.6 mm
// across (radius 2.8). The rule turns on the edge of the hole, so a shot
// centred 8.0 mm out still touches the ten-ring line at 5.2 mm.
const f50 = faceById('issf-50m')
const radii50 = ringRadii(f50)
ok('ten ring radius is 5.2 mm', Math.abs(radii50[0] - 5.2) < 1e-9, String(radii50[0]))
ok('one ring is 154.4 mm across', Math.abs(radii50[9] * 2 - 154.4) < 1e-9, String(radii50[9] * 2))
ok('rings run 10 down to 1', radii50.length === 10)

const ring = (x: number) => scoreShot({ x, y: 0 }, f50, 5.6).value
ok('dead centre is a ten', ring(0) === 10)
ok('edge exactly on the ten line still scores ten', ring(5.2 + 2.8) === 10, `at 8.0 mm -> ${ring(8.0)}`)
ok('a hair further out drops to nine', ring(8.05) === 9, `at 8.05 mm -> ${ring(8.05)}`)
ok('inward gauge is worth a ring', ring(7.5) === 10 && Math.hypot(7.5, 0) > 5.2)
ok('edge on the nine line scores nine', ring(13.2 + 2.8) === 9, `at 16.0 mm -> ${ring(16.0)}`)
ok('outside the one ring scores zero', ring(90) === 0)
ok('inner ten needs the hole edge inside 2.5 mm', scoreShot({x:5.2,y:0}, f50, 5.6).innerTen && !scoreShot({x:5.4,y:0}, f50, 5.6).innerTen)

// A shot right on a line is flagged rather than quietly rounded.
ok('shot on a ring line is flagged borderline', scoreShot({ x: 8.0, y: 0 }, f50, 5.6).borderline)
ok('shot in the middle of a ring is not', !scoreShot({ x: 11.6, y: 0 }, f50, 5.6).borderline)

// Air rifle: a 4.5 mm pellet and a 0.5 mm ten ring.
const fAir = faceById('issf-10m-air')
ok('air ten ring is 0.5 mm across', Math.abs(ringRadii(fAir)[0] * 2 - 0.5) < 1e-9)
ok('air pellet edge on the ten line scores ten', scoreShot({ x: 0.25 + 2.25, y: 0 }, fAir, 4.5).value === 10)
ok('air one ring is 45.5 mm across', Math.abs(ringRadii(fAir)[9] * 2 - 45.5) < 1e-9)

const card = scoreBout([{x:0,y:0},{x:8,y:0},{x:0,y:-16},{x:20,y:20},{x:200,y:0}], f50, 5.6)
ok('bout totals its rings', card.total === 10 + 10 + 9 + 7 + 0, `total=${card.total} rings=${card.rings.map(r=>r.value).join(',')}`)
ok('bout knows what was possible', card.possible === 50)

// A scaled-down face keeps its proportions.
const half = { ...f50, blackMm: f50.blackMm / 2, tenRingMm: f50.tenRingMm / 2, ringSpacingMm: f50.ringSpacingMm / 2 }
ok('half-size face halves the ring radii', Math.abs(ringRadii(half)[0] - radii50[0] / 2) < 1e-9)

// --- Points lost to a bad zero.
const offCentre = mk([{x:12,y:12},{x:14,y:13},{x:13,y:15},{x:12,y:14},{x:14,y:12}])
const om = computeMetrics(offCentre, 'prone', CTX)
ok('score if zeroed beats the score as fired', om.ringTotalIfZeroed > om.ringTotal,
   `${om.ringTotal} -> ${om.ringTotalIfZeroed}`)

// --- Diagnostics.
const bout = (position: Position, pts: {x:number;y:number}[], skiedIn = false, daysAgo = 1, workoutId = 'w'): Bout => {
  const shots = mk(pts)
  return {
    kind: 'precision', id: crypto.randomUUID(), workoutId,
    shotAt: new Date(Date.now() - daysAgo * 86400000).toISOString(),
    position, targetFaceId: DEFAULT_SETTINGS.targetFaceId,
    bulletDiameterMm: DEFAULT_SETTINGS.bulletDiameterMm, imagePath: 'x', shots,
    context: { skiedIn, notes: '' },
    mmPerUnit: 1, metrics: computeMetrics(shots, position, CTX),
  }
}

const offZero = [0,1,2,3].map((i) => bout('prone', [{x:14,y:12},{x:16,y:13},{x:15,y:15},{x:14,y:14},{x:16,y:12}], false, i + 1))
let f = analyse(offZero, DEFAULT_SETTINGS)
ok('zero offset diagnosed', f.some((x) => x.id === 'zero_offset'), f.map(x=>x.id).join(','))
ok('zero drill ranked first', recommend(f)[0]?.drill.addresses.includes('zero_offset') === true, recommend(f)[0]?.drill.name)

const strung = [0,1,2,3].map((i) => bout('prone', [{x:0,y:-18},{x:1,y:-9},{x:-1,y:1},{x:0,y:10},{x:1,y:19}], false, i + 1))
f = analyse(strung, DEFAULT_SETTINGS)
ok('vertical stringing diagnosed', f.some((x) => x.id === 'vertical_stringing'), f.map(x=>x.id).join(','))
ok('breathing drill recommended', recommend(f).some((r) => r.drill.id === 'breathing-pause'))

const cold = [0,1,2,3].map((i) => bout('prone', [{x:25,y:-22},{x:1,y:1},{x:-1,y:2},{x:2,y:-1},{x:0,y:0}], true, i + 1))
f = analyse(cold, DEFAULT_SETTINGS)
ok('cold first shot diagnosed', f.some((x) => x.id === 'cold_first_shot'), f.map(x=>x.id).join(','))
ok('range entry drill recommended', recommend(f).some((r) => r.drill.id === 'range-entry'))

const good = [0,1,2,3].map((i) => bout('prone', [{x:2,y:1},{x:-2,y:2},{x:1,y:-2},{x:-1,y:-1},{x:0,y:1}], false, i + 1))
f = analyse(good, DEFAULT_SETTINGS)
ok('clean shooting gets the progression note', f[0]?.id === 'solid', f.map(x=>x.id).join(','))
ok('progression drill recommended', recommend(f).some((r) => r.drill.id === 'progression'))

const gap = [...[0,1,2].map((i) => bout('prone', [{x:2,y:1},{x:-2,y:2},{x:1,y:-2},{x:-1,y:-1},{x:0,y:1}], false, i+1)),
             ...[0,1,2].map((i) => bout('standing', [{x:40,y:30},{x:-35,y:25},{x:20,y:-40},{x:-30,y:-20},{x:5,y:45}], false, i+4))]
f = analyse(gap, DEFAULT_SETTINGS)
ok('standing gap diagnosed', f.some((x) => x.id === 'standing_gap'), f.map(x=>x.id).join(','))

ok('no findings from no bouts', analyse([], DEFAULT_SETTINGS).length === 0)

// --- Metal advice: stability and timing from which targets fall.
// A pattern string is five letters in the order alpha..echo: H hit, M miss.
const mbout = (position: Position, pattern: string, daysAgo = 1, workoutId = 'wm', heartRate = 0): MetalBout => ({
  kind: 'metal', id: crypto.randomUUID(), workoutId,
  shotAt: new Date(Date.now() - daysAgo * 86400000).toISOString(),
  position, heartRate, comboId: null, targetZone: null,
  hits: Object.fromEntries(METAL_TARGETS.map((t, i) => [t, pattern[i] === 'H'])) as Record<MetalTarget, boolean>,
})
const many = (n: number, make: (i: number) => MetalBout) => Array.from({ length: n }, (_, i) => make(i))
const idsOf = (bs: MetalBout[], dir: 'alpha_to_echo' | 'echo_to_alpha' | 'unknown' = 'alpha_to_echo', ws: Workout[] = []) =>
  analyseMetal({ bouts: bs, workouts: ws, direction: dir === 'unknown' ? undefined : dir }).map((x) => x.id)

const clean = [...many(12, (i) => mbout('prone', 'HHHHH', i + 1)), ...many(12, (i) => mbout('standing', 'HHHHH', i + 1))]
ok('clean metal shooting gets no metal advice', idsOf(clean).length === 0, idsOf(clean).join())

const gapBouts = [...many(7, (i) => mbout('prone', 'HHHHH', i + 1)), ...many(7, (i) => mbout('standing', 'HHMHM', i + 1))]
ok('standing far behind prone is flagged', idsOf(gapBouts).includes('metal_standing_gap'), idsOf(gapBouts).join())
ok('standing gap this big is a priority', analyseMetal({ bouts: gapBouts, workouts: [], direction: 'alpha_to_echo' }).find((x) => x.id === 'metal_standing_gap')?.severity === 'priority')
ok('standing gap stays quiet on too few bouts', !idsOf([...many(5, (i) => mbout('prone', 'HHHHH', i + 1)), ...many(5, (i) => mbout('standing', 'HHMHM', i + 1))]).includes('metal_standing_gap'))

const volume = [...many(9, (i) => mbout('prone', 'HHHHH', i + 1)), ...many(2, (i) => mbout('standing', 'HHHHH', i + 1))]
ok('far fewer standing than prone bouts is flagged', idsOf(volume).includes('metal_standing_volume'), idsOf(volume).join())
ok('prone-only shooting is not nagged about standing volume', !idsOf(many(10, (i) => mbout('prone', 'HHHHH', i + 1))).includes('metal_standing_volume'))

const oneDisc = many(10, (i) => mbout('prone', 'HHMHH', i + 1))
const oneIds = idsOf(oneDisc)
ok('one target missed every time is named', oneIds.includes('metal_one_disc') && !oneIds.includes('metal_scattered'), oneIds.join())
ok('and the target is Charlie', analyseMetal({ bouts: oneDisc, workouts: [], direction: undefined }).some((x) => x.title.startsWith('Charlie')))

const scattered = many(12, (i) => {
  const pat = ['H', 'H', 'H', 'H', 'H']
  pat[i % 5] = 'M'
  pat[(i + 2) % 5] = 'M'
  return mbout('prone', pat.join(''), i + 1)
})
const scIds = idsOf(scattered)
ok('misses spread over every target read as steadiness', scIds.includes('metal_scattered') && !scIds.includes('metal_one_disc'), scIds.join())

const late = many(10, (i) => mbout('prone', i < 7 ? 'HHHMM' : 'HHHHH', i + 1))
ok('late-target misses are flagged for alpha to echo', idsOf(late, 'alpha_to_echo').includes('metal_late_discs'), idsOf(late, 'alpha_to_echo').join())
ok('two targets at the end are not reported as one target', !idsOf(late, 'alpha_to_echo').includes('metal_one_disc'))
ok('end-of-bout misses are not also reported as streaks', !idsOf(late, 'alpha_to_echo').includes('metal_miss_streaks'))
ok('the same bouts read as first-target misses for echo to alpha', idsOf(late, 'echo_to_alpha').includes('metal_first_disc') && !idsOf(late, 'echo_to_alpha').includes('metal_late_discs'), idsOf(late, 'echo_to_alpha').join())
ok('firing order unknown: first and last shot rules stay silent', !idsOf(late, 'unknown').some((id) => id === 'metal_late_discs' || id === 'metal_first_disc' || id === 'metal_miss_streaks'), idsOf(late, undefined).join())

const streaks = [...many(6, (i) => mbout('prone', 'MMMMM', i + 1)), ...many(6, (i) => mbout('prone', 'HHHHH', i + 7))]
ok('a miss followed by more misses is flagged', idsOf(streaks).includes('metal_miss_streaks'), idsOf(streaks).join())

const hr = [...many(6, (i) => mbout('prone', 'HHHHH', i + 1, 'wm', 120)), ...many(6, (i) => mbout('standing', 'HHMMH', i + 1, 'wm', 170))]
ok('hit rate falling at high heart rate is flagged', idsOf(hr).includes('metal_intensity_drop'), idsOf(hr).join())
ok('no heart rates recorded means no heart rate advice', !idsOf(gapBouts).includes('metal_intensity_drop'))

const plainWorkout = (id: string): Workout => ({
  id, startedAt: new Date().toISOString(), name: '', workoutType: 'range', wind: 'none', windDirection: '3', clickLog: [], notes: '', coachNotes: [], raceType: null, dryfireMinutes: 0,
})
const raceWorkout: Workout = { ...plainWorkout('wr'), raceType: 'sprint' }
const rangeWorkout = plainWorkout('wm')
const raceBouts = [...many(6, (i) => mbout('prone', 'HHMMH', i + 1, 'wr')), ...many(6, (i) => mbout('prone', 'HHHHH', i + 1, 'wm'))]
ok('race hit rate well under range is flagged', idsOf(raceBouts, 'alpha_to_echo', [raceWorkout, rangeWorkout]).includes('metal_race_gap'))
ok('without workouts to say which are races, no race advice', !idsOf(raceBouts, 'alpha_to_echo', []).includes('metal_race_gap'))

const old = many(10, (i) => mbout('prone', 'HHMHH', 200 + i))
ok('after a long break the most recent bouts are still read', metalWindow(old).stale && metalWindow(old).bouts.length === 10 && idsOf(old).includes('metal_one_disc'))
ok('no metal bouts, no metal advice', idsOf([]).length === 0)
ok('metal findings map to drills', recommend(analyseMetal({ bouts: gapBouts, workouts: [], direction: 'alpha_to_echo' })).some((r) => r.drill.addresses.includes('metal_standing_gap')))

// --- Sensor sessions: what is saved from a session, and what is read back.
// Five shots Alpha to Echo, 25 mm apart at the 5 m scale, each reached over 1.5 s of aim samples every 20 ms.
const sensorCentres = [-50, -25, 0, 25, 50]
const sensorMarks = sensorCentres.map((x, i) => ({ n: i + 1, x, y: 0, hit: true, t: (i + 1) * 1500 }))
const sensorTrack: [number, number, number, number][] = []
sensorCentres.forEach((x, i) => {
  const from = i === 0 ? -80 : sensorCentres[i - 1]
  // The rifle arrives within half a second and then holds, with a little wobble: the last second is a hold.
  for (let k = 0; k < 75; k++) sensorTrack.push([i * 1500 + k * 20, from + (x - from) * Math.min(1, k / 20) + Math.sin(k * 1.7) * 0.4, Math.cos(k * 2.3) * 0.3, i])
})
const savedShots = sensorShotsFrom(sensorMarks, sensorTrack)
ok('every shot is saved with its nearest target', savedShots.map((x) => x.target).join() === '0,1,2,3,4')
ok('each shot keeps its leg time and a simplified route', savedShots.every((x) => x.legMs > 1000 && x.route.length >= 2 && x.route.length < 30), savedShots.map((x) => `${x.legMs}/${x.route.length}`).join(' '))
ok('steadiness before the pull is measured when there are samples', savedShots.every((x) => x.hold !== null && x.hold < 3 && x.speed !== null), savedShots.map((x) => x.hold).join())
ok('a shot with no aim samples before it has no steadiness figure', sensorShotsFrom([{ n: 1, x: 0, y: 0, hit: true, t: 500 }], [])[0].hold === null)

const sensorSession = (id: string, position: 'prone' | 'standing', shots: typeof savedShots, startedAt = new Date().toISOString()) =>
  ({ id, workoutId: 'w-' + id, startedAt, position, minutes: 8, shots })
const miss = (n: number) => ({ ...savedShots[0], n, hit: false, x: 5, y: 9, target: 0 })
ok('a bout is five shots, and a short one is marked incomplete', JSON.stringify(sensorBouts([...savedShots, ...savedShots.slice(0, 2)]).map((b) => b.complete)) === '[true,false]')
const fullSession = sensorSession('a', 'prone', savedShots)
const partSession = sensorSession('b', 'standing', savedShots.slice(0, 3))
ok('only whole bouts become per-target bouts', sensorAsBouts([fullSession, partSession]).length === 1)
ok('a target counts as hit when a shot of the bout hit it', Object.values(sensorAsBouts([fullSession])[0].hits).every(Boolean))
const oneMiss = sensorSession('c', 'prone', [...savedShots.slice(0, 2), { ...savedShots[2], hit: false }, ...savedShots.slice(3)])
ok('a missed target reads as not hit', sensorAsBouts([oneMiss])[0].hits.charlie === false && sensorAsBouts([oneMiss])[0].hits.alpha === true)
ok('a bout carries its steadiness at the 50 m scale', (sensorAsBouts([fullSession])[0].hold ?? 99) < 30)
const sum = sensorSummary([fullSession, partSession, sensorSession('d', 'prone', [miss(1), miss(2)])])
ok('the summary counts shots and hits by position', sum.shots === 10 && sum.hits === 8 && sum.byPosition.prone.shots === 7 && sum.byPosition.standing.hits === 3 && sum.ratePct === 80, JSON.stringify(sum))
ok('a session reads as one line', sensorLine(fullSession) === '5 of 5 shots hit, prone', sensorLine(fullSession))
ok('saved legs rebuild for the route picture', legsOf(savedShots).size === 5 && legsOf(savedShots).get(2)!.points.length === savedShots[2].route.length)
const rebuilt = rowsFromLegs(savedShots)
ok('a saved route replays over the time it took, leg by leg', rebuilt.length >= 10 && Math.abs(rebuilt[rebuilt.length - 1][0] - savedShots.reduce((n, x) => n + x.legMs, 0)) < 1 && rebuilt.every((r, i) => i === 0 || r[0] >= rebuilt[i - 1][0]))

// --- The shooting library: every entry cites real sources, every source is used.
ok('library entry ids are unique', new Set(ENTRIES.map((e) => e.id)).size === ENTRIES.length)
ok('every entry names at least one source that exists', ENTRIES.every((e) => e.sources.length > 0 && e.sources.every((x) => sourceById(x.id))), ENTRIES.filter((e) => !e.sources.every((x) => sourceById(x.id))).map((e) => e.id).join())
ok('every entry has a summary, a title, a topic and a season', ENTRIES.every((e) => e.title && e.summary.length > 60 && FOCUS_LABEL[e.focus] && e.phases.length > 0))
ok('every source is cited by at least one entry', SOURCES.every((src) => ENTRIES.some((e) => e.sources.some((x) => x.id === src.id))), SOURCES.filter((src) => !ENTRIES.some((e) => e.sources.some((x) => x.id === src.id))).map((x) => x.id).join())
ok('every source has authors, year, title, venue and a link', SOURCES.every((src) => src.authors && src.year > 2000 && src.title && src.venue && src.url.startsWith('https://')))
ok('every phase of the year has library entries', (['transition', 'general', 'specific', 'early', 'competition'] as SeasonPhase[]).every((ph) => entriesForPhase(ph).length > 0))
ok('every finding links only to entries that exist', Object.values(FINDING_LIBRARY).every((ids) => ids!.every((id) => ENTRIES.some((e) => e.id === id))))
ok('a finding opens its own entries', entriesForFinding('metal_standing_gap').length > 0 && entriesForFinding('early_signs').length === 0)
ok('every metal finding leads into the library', ['metal_standing_gap', 'metal_standing_volume', 'metal_one_disc', 'metal_scattered', 'metal_late_discs', 'metal_first_disc', 'metal_miss_streaks', 'metal_intensity_drop', 'metal_race_gap'].every((id) => entriesForFinding(id as Parameters<typeof entriesForFinding>[0]).length > 0))
ok('a reference reads in full', formatReference(sourceById('krueger2026')!).startsWith('Krüger, A., Harbour, E., & Finkenzeller, T. (2026). Breathing patterns'), formatReference(sourceById('krueger2026')!))
ok('a short citation names the lead author', shortCitation(sourceById('krueger2026')!) === 'Krüger et al. (2026)' && shortCitation(sourceById('koykka2024')!) === 'Köykkä (2024)', shortCitation(sourceById('koykka2024')!))
ok('drill steps in the library never suggest live fire with a band', !ENTRIES.some((e) => /live ammunition/i.test(e.summary) && !/never|dry/i.test((e.safety ?? '') + e.summary)))

// --- Season phase, from the month alone.
const phases: SeasonPhase[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((m) => seasonPhase(new Date(2026, m - 1, 15)))
ok('season phases by month', phases.join() === 'competition,competition,competition,transition,transition,general,general,general,specific,specific,early,early', phases.join())
ok('every phase has a label', (['transition', 'general', 'specific', 'early', 'competition'] as SeasonPhase[]).every((p) => SEASON_PHASE_LABEL[p].length > 0))
ok('month edges: 1 June is general, 31 August too, 1 September specific', seasonPhase(new Date(2026, 5, 1)) === 'general' && seasonPhase(new Date(2026, 7, 31)) === 'general' && seasonPhase(new Date(2026, 8, 1)) === 'specific')

// --- Shooting direction: alpha is leftmost, echo rightmost.
ok('alpha to echo fires alpha first', shotOrder('alpha_to_echo').join() === 'alpha,bravo,charlie,delta,echo')
ok('echo to alpha fires echo first', shotOrder('echo_to_alpha').join() === 'echo,delta,charlie,bravo,alpha')
ok('shot order never touches the master list', METAL_TARGETS.join() === 'alpha,bravo,charlie,delta,echo')

// --- Never silent once there is enough to judge: an ordinary round group,
// centred, with nothing a rule can name and too loose for the "nothing broken"
// note, still gets an honest answer instead of an empty section.
const ordinary = (i: number) => bout('standing', [0, 1, 2, 3, 4].map((k) => {
  const a = (k / 5) * 2 * Math.PI + i
  return { x: 30 * Math.cos(a), y: 30 * Math.sin(a) }
}), false, i + 1)
f = analyse([0, 1, 2, 3].map(ordinary), DEFAULT_SETTINGS)
ok('an unremarkable group still gets a read', f.length === 1 && f[0].id === 'no_standout', f.map((x) => x.id).join(','))
ok('that read points at drills', recommend(f).length > 0)
ok('two ordinary bouts stay quiet rather than guess', analyse([0, 1].map(ordinary), DEFAULT_SETTINGS).every((x) => x.id !== 'no_standout'))
ok('a clean group gets the progression note, not "no standout"', !analyse(good, DEFAULT_SETTINGS).some((x) => x.id === 'no_standout'))

// --- Early signs: too few bouts (n<3) for any confirmed rule to fire, but
// the group is meaningfully off-centre — should say so rather than stay
// silent. Standing hit radius is 57.5 mm; 17 mm offset clears the 0.25x
// bar (14.375 mm) but not zero_offset's own 0.35x bar (20.125 mm), and the
// tiny 4 mm mean radius keeps wide_group and the stringing checks well out
// of range, isolating this to the new fallback alone.
const thinOffCentre = [0, 1].map((i) =>
  bout('standing', [{x:22,y:0},{x:12,y:0},{x:17,y:5},{x:17,y:-5},{x:17,y:0}], false, i + 1),
)
f = analyse(thinOffCentre, DEFAULT_SETTINGS)
ok('early signs surfaced from a thin, off-centre sample', f.some((x) => x.id === 'early_signs'), f.map(x=>x.id).join(','))

// A thin sample with genuinely clean numbers should stay quiet — this is
// not "always say something for n<3", only "don't hide a real signal".
const thinClean = [0, 1].map((i) =>
  bout('standing', [{x:2,y:1},{x:-2,y:2},{x:1,y:-2},{x:-1,y:-1},{x:0,y:1}], false, i + 1),
)
f = analyse(thinClean, DEFAULT_SETTINGS)
ok('no early-signs false positive on a thin, clean sample', !f.some((x) => x.id === 'early_signs'), f.map(x=>x.id).join(','))

// --- Wind sensitivity: same shooter, tight both times, but pushed sideways
// only in the bouts shot in strong wind.
const mkWorkout = (id: string, wind: Workout['wind']): Workout => ({
  id, startedAt: new Date().toISOString(), name: '', workoutType: 'range', wind, windDirection: '3', clickLog: [], notes: '', coachNotes: [], raceType: null, dryfireMinutes: 0,
})
const calmBouts = [0, 1].map((i) => bout('prone', [{x:2,y:1},{x:1,y:-1},{x:3,y:0},{x:1,y:1},{x:2,y:-1}], false, i+1, `w-calm-${i}`))
const windyBouts = [0, 1].map((i) => bout('prone', [{x:16,y:1},{x:14,y:-1},{x:15,y:0},{x:14,y:1},{x:16,y:-1}], false, i+1, `w-windy-${i}`))
const windWorkouts = [
  ...calmBouts.map((b) => mkWorkout(b.workoutId, 'none')),
  ...windyBouts.map((b) => mkWorkout(b.workoutId, 'strong')),
]
f = analyse([...calmBouts, ...windyBouts], DEFAULT_SETTINGS, windWorkouts)
ok('wind sensitivity diagnosed', f.some((x) => x.id === 'wind_sensitivity'), f.map(x=>x.id).join(','))
ok('wind sensitivity silent with no workouts given', !analyse([...calmBouts, ...windyBouts], DEFAULT_SETTINGS).some((x) => x.id === 'wind_sensitivity'))

// --- Single-bout read: the same strung-vertically shape as above, from one
// bout alone, with no trend to confirm it against.
const oneStrung = bout('prone', [{x:0,y:-18},{x:1,y:-9},{x:-1,y:1},{x:0,y:10},{x:1,y:19}])
ok('single bout flags vertical stringing', analyseSingleBout(oneStrung, DEFAULT_SETTINGS).some((x) => x.id === 'vertical_stringing'))
ok('single bout cannot see a drift trend', !analyseSingleBout(oneStrung, DEFAULT_SETTINGS).some((x) => x.id === 'fatigue_drift'))

// Changing the face rescales every score without touching the stored shots.
const airSettings: Settings = { ...DEFAULT_SETTINGS, targetFaceId: 'issf-10m-air', bulletDiameterMm: 4.5 }
ok('the same group scores lower on the smaller air face',
   computeMetrics(tight, 'prone', settingsContext(airSettings)).ringTotal <
     computeMetrics(tight, 'prone', CTX).ringTotal)

// A bout carries the face it was shot on, so changing the setting later must
// not rescore old paper against a target it was never fired at.
const fiftyBout = bout('prone', [{x:14,y:14},{x:16,y:14},{x:15,y:16},{x:14,y:15},{x:16,y:16}])
ok('an old bout keeps its own face',
   computeMetrics(fiftyBout.shots, 'prone', scoringContext(fiftyBout, airSettings)).ringTotal ===
     computeMetrics(fiftyBout.shots, 'prone', CTX).ringTotal,
   `bout face = ${fiftyBout.targetFaceId}`)
ok('a bout saved before faces existed falls back to settings',
   scoringContext(
     { targetFaceId: undefined as unknown as string, bulletDiameterMm: undefined as unknown as number },
     airSettings,
   ).faceId === 'issf-10m-air')
ok('single shot does not crash', computeMetrics(mk([{x:1,y:1}]), 'prone', CTX).meanRadius === 0)

// --- Crop-and-zoom detection: the maths that lets the model be sent a
// zoomed-in view of one aiming mark instead of the whole photo.
const unrotatedBox = ellipseBoundingBox(0.2, 0.1, 0)
ok('unrotated ellipse bbox is its own axes', Math.abs(unrotatedBox.halfWidth - 0.2) < 1e-9 && Math.abs(unrotatedBox.halfHeight - 0.1) < 1e-9)
const rotatedBox = ellipseBoundingBox(0.2, 0.1, 90)
ok('a 90-degree rotation swaps the axes', Math.abs(rotatedBox.halfWidth - 0.1) < 1e-9 && Math.abs(rotatedBox.halfHeight - 0.2) < 1e-9)

// A square photo, black centred, so the crop can be checked against the
// known outer/black ratio for the 50 m face without perspective muddying it.
const centredBull: Bull = { id: 'b', centre: { x: 0.5, y: 0.5 }, semiMajor: 0.1, semiMinor: 0.1, rotationDeg: 0, holes: [] }
const outerToBlack = (radii50[radii50.length - 1]) / (f50.blackMm / 2)
const rect = outerRingCrop(centredBull, f50, 1, 1)
ok('outer-ring crop scales by the printed face\'s own ring geometry',
   Math.abs((rect.x1 - centredBull.centre.x) - centredBull.semiMajor * outerToBlack) < 1e-9,
   `expected ${(centredBull.semiMajor * outerToBlack).toFixed(4)}, got ${(rect.x1 - centredBull.centre.x).toFixed(4)}`)
ok('outer-ring crop is wider than the black alone', rect.x1 - rect.x0 > centredBull.semiMajor * 2)

// Cropping and remapping a point should be lossless: what goes in comes back out.
const wideRect = { x0: 0.2, y0: 0.1, x1: 0.6, y1: 0.7 }
const known = fromCropFraction(wideRect, 0.25, 0.75)
ok('crop remap recovers a corner', Math.abs(known.x - 0.3) < 1e-9 && Math.abs(known.y - 0.55) < 1e-9, JSON.stringify(known))
const inverseX = (known.x - wideRect.x0) / (wideRect.x1 - wideRect.x0)
const inverseY = (known.y - wideRect.y0) / (wideRect.y1 - wideRect.y0)
ok('crop remap round-trips', Math.abs(inverseX - 0.25) < 1e-9 && Math.abs(inverseY - 0.75) < 1e-9)
ok('crop width-fraction scales a length by the crop width only',
   Math.abs(fromCropWidthFraction(wideRect, 0.5) - 0.2) < 1e-9)

// --- Metal bouts: no photo, no shape — a hit rate per position, and per target.
const metal = (position: Position, missed: MetalTarget[]): MetalBout => ({
  kind: 'metal', id: crypto.randomUUID(), workoutId: 'w',
  shotAt: new Date().toISOString(), position, heartRate: 0, comboId: null, targetZone: null,
  hits: Object.fromEntries(METAL_TARGETS.map((t) => [t, !missed.includes(t)])) as Record<MetalTarget, boolean>,
})
const metalSet = [metal('prone', []), metal('prone', ['alpha']), metal('standing', ['alpha', 'bravo'])]
const stats = metalStats(metalSet)
const proneStat = stats.find((s) => s.position === 'prone')
const standingStat = stats.find((s) => s.position === 'standing')
ok('metal hit rate averages across bouts of the same position', proneStat?.hitRatePct === 90, JSON.stringify(proneStat))
ok('metal hit rate is independent per position', standingStat?.hitRatePct === 60, JSON.stringify(standingStat))
ok('a position with no metal bouts is left out', metalStats([metal('prone', [])]).length === 1)
ok('no metal bouts gives no stats', metalStats([]).length === 0)
ok('hitCount and missCount are complementary', hitCount(metal('prone', ['alpha', 'bravo']).hits) + missCount(metal('prone', ['alpha', 'bravo']).hits) === METAL_TARGETS.length)

// A target missed disproportionately often is exactly the pattern per-target
// recording exists to surface — a bare miss count could never show this.
const patternSet = [metal('prone', ['alpha']), metal('prone', ['alpha']), metal('standing', ['charlie'])]
const targets = targetStats(patternSet)
const alpha = targets.find((t) => t.target === 'alpha')
const charlie = targets.find((t) => t.target === 'charlie')
ok('the target missed most often is identifiable', alpha?.misses === 2 && alpha?.missRatePct === 67, JSON.stringify(alpha))
ok('a target missed once elsewhere is tracked separately', charlie?.misses === 1 && charlie?.missRatePct === 33, JSON.stringify(charlie))
ok('no bouts gives no target stats', targetStats([]).length === 0)

// --- Deterministic black-locator: synthetic images with a known answer,
// covering exactly the failure modes real photos exposed (see blackLocator.ts).
function blankCanvas(width: number, height: number): PixelBuffer {
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  return { width, height, data }
}
function paintDisc(img: PixelBuffer, cx: number, cy: number, r: number, gray: number, rInner = 0) {
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const d2 = (x - cx) ** 2 + (y - cy) ** 2
      if (d2 <= r * r && d2 >= rInner * rInner) {
        const i = (y * img.width + x) * 4
        img.data[i] = img.data[i + 1] = img.data[i + 2] = gray
      }
    }
  }
}
function paintSquare(img: PixelBuffer, x0: number, y0: number, size: number, gray: number) {
  for (let y = y0; y < y0 + size; y++) {
    for (let x = x0; x < x0 + size; x++) {
      const i = (y * img.width + x) * 4
      img.data[i] = img.data[i + 1] = img.data[i + 2] = gray
    }
  }
}

{
  const img = blankCanvas(200, 200)
  paintDisc(img, 100, 100, 60, 10)
  const r = locateBlack(img)
  ok(
    'finds a plain black target on white',
    r !== null && Math.abs(r.cx - 100) < 2 && Math.abs(r.cy - 100) < 2 && Math.abs(r.semiMajor - 60) < 2,
    JSON.stringify(r),
  )
}

{
  // A flash-blown shot hole inside the black must not fragment it — the
  // real bug this fixed (blackLocator.ts's fillEnclosedHoles).
  const img = blankCanvas(200, 200)
  paintDisc(img, 100, 100, 60, 10)
  paintDisc(img, 90, 90, 8, 255)
  const r = locateBlack(img)
  ok(
    'a small enclosed flash hole is filled, not left fragmenting the target',
    r !== null && Math.abs(r.semiMajor - 60) < 3 && r.fillRatio > 0.9,
    JSON.stringify(r),
  )
}

{
  // A separate dark shape sitting nearby — a shadow, a score table — must
  // never get welded onto the real black the way naive dilation did.
  const img = blankCanvas(300, 300)
  paintDisc(img, 60, 60, 40, 10)
  paintSquare(img, 250, 250, 20, 10)
  const r = locateBlack(img)
  ok(
    'a separate nearby dark shape is not merged into the black',
    r !== null && Math.abs(r.cx - 60) < 3 && Math.abs(r.cy - 60) < 3 && Math.abs(r.semiMajor - 40) < 3,
    JSON.stringify(r),
  )
}

{
  // The gap between the black and an outer scoring ring is also technically
  // "enclosed," but far too big to be a shot hole — must stay unfilled.
  const img = blankCanvas(300, 300)
  paintDisc(img, 150, 150, 40, 10)
  paintDisc(img, 150, 150, 75, 10, 70)
  const r = locateBlack(img)
  ok(
    'the gap to an outer scoring ring is too big to fill, so only the black is measured',
    r !== null && Math.abs(r.semiMajor - 40) < 3,
    JSON.stringify(r),
  )
}

{
  const img = blankCanvas(200, 200)
  paintDisc(img, 100, 100, 3, 10)
  ok('a speck too small to be a real aiming mark is ignored', locateBlack(img) === null)
}

{
  // A good shooter blows out the centre of the black with overlapping
  // shots — too big a hole to count as a small flash spot, so it stays
  // unfilled. A mass-based fit would drag the centre toward the remaining
  // crescent; the boundary fit never looks at the interior at all.
  const img = blankCanvas(200, 200)
  paintDisc(img, 100, 100, 60, 10)
  paintDisc(img, 115, 100, 20, 255)
  const r = locateBlack(img)
  ok(
    'a blown-out centre cluster does not drag the fit off-centre',
    r !== null && Math.abs(r.cx - 100) < 2 && Math.abs(r.cy - 100) < 2 && Math.abs(r.semiMajor - 60) < 2,
    JSON.stringify(r),
  )
}

// --- Scope: analysis only sees bouts shot in the workouts it was given.
{
  const mine = [{ id: 'w1' }, { id: 'w2' }]
  const items = [{ workoutId: 'w1', n: 1 }, { workoutId: 'w2', n: 2 }, { workoutId: 'someone-elses', n: 3 }]
  const kept = ofWorkouts(items, mine)
  ok('scope: keeps bouts from the given workouts', kept.length === 2 && kept.every((k) => k.workoutId !== 'someone-elses'))
  ok('scope: no workouts means no bouts', ofWorkouts(items, []).length === 0)
  ok('scope: does not mutate its input', items.length === 3)
}

// --- Coach-context export: range and race only, in the shape NordicAim's spec describes.
{
  const noon = (m: number, d: number, h = 12) => new Date(2026, m - 1, d, h).toISOString()
  const wk = (id: string, startedAt: string, over: Partial<Workout>): Workout => ({
    id, startedAt, name: '', workoutType: 'range', wind: 'none', windDirection: '12', clickLog: [],
    notes: '', coachNotes: [], raceType: null, dryfireMinutes: 0, ...over,
  })
  const training = wk('t', noon(9, 20), {
    wind: 'moderate', windDirection: '3',
    clickLog: [
      { id: 'c1', loggedAt: noon(9, 20, 12), vertical: 3, verticalDir: 'down', horizontal: 2, horizontalDir: 'right', clips: 1, note: '  ' },
      { id: 'c2', loggedAt: noon(9, 20, 13), vertical: 1, verticalDir: 'up', horizontal: 4, horizontalDir: 'left', clips: 0, note: 'back a bit' },
    ],
  })
  const race = wk('r', noon(9, 21), { raceType: 'sprint', wind: 'none' })
  const dry = wk('d', noon(9, 22), { workoutType: 'dryfire', dryfireMinutes: 20 })
  const mb = (id: string, workoutId: string, missed: MetalTarget[], over: Partial<MetalBout> = {}): MetalBout => ({
    kind: 'metal', id, workoutId, shotAt: noon(9, 20, 14), position: 'prone', heartRate: 0,
    comboId: null, targetZone: null,
    hits: Object.fromEntries(METAL_TARGETS.map((t) => [t, !missed.includes(t)])) as Record<MetalTarget, boolean>,
    ...over,
  })
  const metal = [
    mb('m1', 't', ['bravo', 'echo'], { comboId: 'combo-1', targetZone: 2, rangeSeconds: 38.4 }),
    mb('m2', 'r', []),
    mb('m3', 'd', []), // a metal bout hanging off a dry-fire session must not leak in
  ]
  const ctx = buildCoachContext([training, race, dry], metal, new Date(2026, 8, 23, 9))

  ok('coach-context: shape and version', ctx.format === 'coach-context' && ctx.formatVersion === 1 && ctx.source.app === '545-coach')
  ok('coach-context: dry-fire sessions are left out', ctx.windConditions.length === 2 && ctx.metalSessions.length === 2)
  ok('coach-context: range spans the exported sessions', ctx.range.from === '2026-09-20' && ctx.range.to === '2026-09-21')
  ok('coach-context: target order is alpha..echo', JSON.stringify(ctx.metalSessions[0].discHits) === '[true,false,true,true,false]')
  ok('coach-context: hit rate is hits over five', Math.abs(ctx.metalSessions[0].hitRate - 0.6) < 1e-9)
  ok('coach-context: combo, zone and race carry through', ctx.metalSessions[0].comboGroup === 'combo-1' && ctx.metalSessions[0].targetZone === 2 && ctx.metalSessions[1].race === 'sprint')
  ok('coach-context: range time carries through, null when untimed', ctx.metalSessions[0].rangeTimeSeconds === 38.4 && ctx.metalSessions[1].rangeTimeSeconds === null)
  ok('coach-context: clicks are signed, up/right positive', ctx.zeroAdjustments[0].verticalClicks === -3 && ctx.zeroAdjustments[0].horizontalClicks === 2 && ctx.zeroAdjustments[1].verticalClicks === 1 && ctx.zeroAdjustments[1].horizontalClicks === -4)
  ok('coach-context: click notes are never exported', ctx.zeroAdjustments.every((z) => z.note === null) && !JSON.stringify(ctx).includes('back a bit'))
  ok('coach-context: wind keeps band and clock direction, no speed', ctx.windConditions[0].note === 'moderate' && ctx.windConditions[0].direction === '3' && ctx.windConditions[0].speedKph === null)
  ok('coach-context: no wind has no direction', ctx.windConditions[1].note === 'none' && ctx.windConditions[1].direction === null)
  ok('coach-context: local date, not UTC', localDate(new Date(2026, 8, 20, 23, 30).toISOString()) === '2026-09-20')
  const empty = buildCoachContext([dry], [], new Date(2026, 8, 23, 9))
  ok('coach-context: nothing to export still yields a valid empty file', empty.metalSessions.length === 0 && empty.range.from === '2026-09-23')
}

// --- Goals: progress comes from logged training, inside the goal's own window.
{
  const day = (d: number, h = 12) => new Date(2026, 8, d, h).toISOString()
  const goal = (over: Partial<Goal>): Goal => ({
    id: 'g', scope: 'athlete', programId: null, metric: 'metal_hit_rate', position: null, target: 80,
    startsOn: '2026-09-10', endsOn: '2026-09-30', shared: false, achievedAt: null, achievedValue: null, archivedAt: null, celebratedAt: null, createdAt: '2026-09-10T08:00:00Z', ...over,
  })
  const metalAt = (d: number, position: Position, missed: MetalTarget[]): MetalBout => ({
    kind: 'metal', id: `m${d}${position}${missed.join('')}`, workoutId: 'w', shotAt: day(d), position, heartRate: 0,
    comboId: null, targetZone: null,
    hits: Object.fromEntries(METAL_TARGETS.map((t) => [t, !missed.includes(t)])) as Record<MetalTarget, boolean>,
  })
  const none = { workouts: [], bouts: [], metalBouts: [] }
  const today = new Date(2026, 8, 20, 9)

  // Metal hit rate
  const five = [1, 2, 3, 4, 5].map((i) => metalAt(10 + i, 'prone', i === 1 ? ['alpha'] : []))
  const metalGoal = evaluateGoal(goal({}), { ...none, metalBouts: five }, today)
  ok('goal: metal hit rate is hits over shots in the window', metalGoal.value !== null && Math.abs(metalGoal.value - 96) < 1e-9)
  ok('goal: met once the minimum bouts are in and the target reached', metalGoal.status === 'achieved')
  const thin = evaluateGoal(goal({}), { ...none, metalBouts: five.slice(0, 2) }, today)
  ok('goal: one or two perfect bouts do not count as met', thin.status === 'active' && thin.sample === 2 && thin.needed === 5)
  const outside = evaluateGoal(goal({}), { ...none, metalBouts: [...five, metalAt(5, 'prone', []), metalAt(28, 'prone', [])].filter((b) => b.shotAt !== day(28)) }, today)
  ok('goal: bouts before the start date are ignored', outside.sample === 5)
  const standingOnly = evaluateGoal(goal({ position: 'standing' }), { ...none, metalBouts: five }, today)
  ok('goal: a position goal only counts that position', standingOnly.sample === 0 && standingOnly.value === null)

  // Precision score
  const precision = (d: number, total: number): Bout => ({
    kind: 'precision', id: `p${d}`, workoutId: 'w', shotAt: day(d), position: 'prone',
    metrics: { ringTotal: total, ringPossible: 100 },
  }) as unknown as Bout
  const precisionGoal = evaluateGoal(goal({ metric: 'precision_score', target: 85 }), { ...none, bouts: [precision(11, 90), precision(12, 80), precision(13, 88)] }, today)
  ok('goal: precision score is points over possible', precisionGoal.value !== null && Math.abs(precisionGoal.value - (258 / 300) * 100) < 1e-9)
  ok('goal: precision met at three bouts', precisionGoal.status === 'achieved' && precisionGoal.sample === 3)

  // Dry-fire minutes
  const dry = (d: number, minutes: number): Workout => ({
    id: `d${d}`, startedAt: day(d), name: '', workoutType: 'dryfire', wind: 'none', windDirection: '12', clickLog: [],
    notes: '', coachNotes: [], raceType: null, dryfireMinutes: minutes,
  })
  const dryGoal = goal({ metric: 'dryfire_minutes', target: 100 })
  const dryHalf = evaluateGoal(dryGoal, { ...none, workouts: [dry(11, 30), dry(12, 20), dry(2, 500)] }, today)
  ok('goal: dry-fire minutes sum inside the window only', dryHalf.value === 50 && dryHalf.status === 'active' && Math.abs(dryHalf.fraction - 0.5) < 1e-9)
  ok('goal: dry-fire needs no minimum sample', evaluateGoal(dryGoal, { ...none, workouts: [dry(11, 100)] }, today).status === 'achieved')

  // Status over time
  ok('goal: past its end date and unmet is missed', evaluateGoal(goal({ endsOn: '2026-09-15' }), none, today).status === 'missed')
  ok('goal: the end date itself is still active', evaluateGoal(goal({ endsOn: '2026-09-20' }), none, today).status === 'active')
  const kept = evaluateGoal(goal({ achievedAt: day(14), achievedValue: 90, endsOn: '2026-09-15' }), none, today)
  ok('goal: once achieved it stays achieved, at the value it was met', kept.status === 'achieved' && kept.value === 90)
  ok('goal: only a freshly met goal needs recording', newlyAchieved(goal({}), metalGoal) && !newlyAchieved(goal({ achievedAt: day(14), achievedValue: 90 }), metalGoal))
  // Archive, filter and celebration
  const rowOf = (over: Partial<Goal>) => { const g = goal(over); return { g, p: evaluateGoal(g, none, today) } }
  const rows = [rowOf({}), rowOf({ endsOn: '2026-09-15' }), rowOf({ endsOn: '2026-09-15', archivedAt: day(16) })]
  ok('goal: live filter hides archived goals only', goalsFor(rows, 'live').length === 2 && goalsFor(rows, 'live').every(({ g }) => !g.archivedAt))
  ok('goal: all filter shows archived goals too', goalsFor(rows, 'all').length === 3)
  ok('goal: only a finished goal can be archived', !canArchive(rows[0].p) && canArchive(rows[1].p))
  // An athlete archiving a program goal from their own page
  const programRow = (id: string, over: Partial<Goal> = {}) => { const r = rowOf({ id, scope: 'program', metric: 'dryfire_minutes', endsOn: '2026-09-15', ...over }); return r }
  const dismissRows = [programRow('p1'), programRow('p2'), programRow('p3', { archivedAt: day(10) }), rowOf({ id: 'own' })]
  const dismissedAt = new Map([['p1', day(16)], ['p3', day(17)], ['own', day(17)]])
  const applied = applyDismissals(dismissRows, dismissedAt)
  ok('goal: a program goal the athlete archived is archived on their page', applied[0].g.archivedAt === day(16) && goalsFor(applied, 'live').map(({ g }) => g.id).join() === 'p2,own')
  ok('goal: a program goal they have not archived stays live', applied[1].g.archivedAt === null || applied[1].g.archivedAt === undefined)
  ok("goal: a coach's archive keeps the coach's date", applied[2].g.archivedAt === day(10))
  ok('goal: the athlete switch never touches their own goals', applied[3].g.archivedAt === dismissRows[3].g.archivedAt)
  ok('goal: nothing dismissed changes nothing', applyDismissals(dismissRows, new Map()).every((r, i) => r === dismissRows[i]))
  const won = rowOf({ achievedAt: day(14), achievedValue: 90 })
  ok('goal: an achieved goal not yet celebrated is celebrated', needsCelebration(won.g, won.p))
  ok('goal: it is celebrated only once', !needsCelebration(...((r) => [r.g, r.p] as const)(rowOf({ achievedAt: day(14), achievedValue: 90, celebratedAt: day(15) }))))
  ok('goal: a missed or live goal is not celebrated', !needsCelebration(rows[0].g, rows[0].p) && !needsCelebration(rows[1].g, rows[1].p))
  ok('goal: achieved text names the date and value; none for an unmet goal',
    goalAchievedText(goal({}))=== null && /^Achieved .+ at 90%$/.test(goalAchievedText(goal({ achievedAt: new Date().toISOString(), achievedValue: 90 })) ?? ''))
  // Range goals leave race bouts to Race performance
  const raceWk: Workout = { id: 'race1', startedAt: day(12), name: '', workoutType: 'range', wind: 'none', windDirection: '12', clickLog: [], notes: '', coachNotes: [], raceType: 'sprint', dryfireMinutes: 0 }
  const raceMissed = { ...metalAt(12, 'prone', ['alpha', 'bravo', 'charlie', 'delta', 'echo']), id: 'mrace', workoutId: 'race1' }
  const withRace = evaluateGoal(goal({}), { workouts: [raceWk], bouts: [], metalBouts: [...five, raceMissed] }, today)
  ok('goal: a metal goal ignores race bouts', withRace.sample === 5 && withRace.value !== null && Math.abs(withRace.value - 96) < 1e-9)

  // Program goals: process totals from the server, met only with enough athletes behind them
  const programGoal = (over: Partial<Goal>) => goal({ scope: 'program', programId: 'p1', metric: 'sessions', target: 40, ...over })
  const aggregate = (value: number | null, contributors: number, hidden = false) => ({ value, contributors, hidden })
  ok('program goal: below target is active', evaluateProgramGoal(programGoal({}), aggregate(25, 5), today).status === 'active')
  ok('program goal: met with enough athletes', evaluateProgramGoal(programGoal({}), aggregate(41, 4), today).status === 'achieved')
  ok('program goal: a total from too few athletes does not count', evaluateProgramGoal(programGoal({}), aggregate(50, 2), today).status === 'active')
  ok('program goal: hidden figure stays hidden and shows no value', evaluateProgramGoal(programGoal({}), aggregate(null, 2, true), today).hidden === true && evaluateProgramGoal(programGoal({}), aggregate(null, 2, true), today).value === null)
  ok('program goal: past its end unmet is missed', evaluateProgramGoal(programGoal({ endsOn: '2026-09-15' }), aggregate(10, 5), today).status === 'missed')
  const keptProgram = evaluateProgramGoal(programGoal({ achievedAt: day(14), achievedValue: 44, endsOn: '2026-09-15' }), aggregate(30, 5), today)
  ok('program goal: once achieved it stays, at the recorded total', keptProgram.status === 'achieved' && keptProgram.value === 44 && !keptProgram.hidden)
  const pg = programGoal({ metric: 'dryfire_minutes', target: 10 })
  ok('program goal: a total past the target with too few athletes explains itself',
    /target reached, but it only counts once 3 athletes have contributed \(1 so far\)/.test(goalStatusText(pg, evaluateProgramGoal(pg, aggregate(11, 1), today))))
  ok('program goal: a total short of target says how many athletes are needed',
    /counts once 3 athletes contribute \(2 so far\)/.test(goalStatusText(pg, evaluateProgramGoal(pg, aggregate(6, 2), today))))
  ok('program goal: with enough athletes it just counts them', goalStatusText(pg, evaluateProgramGoal(pg, aggregate(6, 4), today)) === '6 min of 10 min · 4 athletes')
  ok('program goal: process measures read plainly', goalTitle(programGoal({})) === '40 sessions' && goalTitle(programGoal({ metric: 'dryfire_minutes', target: 600 })) === 'Dry-fire 600 min')
  ok('goal: titles read plainly', goalTitle(goal({ position: 'prone' })) === 'Metal hit rate 80% · prone' && goalTitle(dryGoal) === 'Dry-fire 100 min')
}

// --- National Team test.
{
  const face = faceById(DEFAULT_SETTINGS.targetFaceId)
  const radii = ringRadii(face)
  const half = DEFAULT_SETTINGS.bulletDiameterMm / 2
  // A shot whose hole edge sits midway between two ring lines: radii[i] is the edge of ring 10 - i.
  const inRing = (value: number) => ({ x: (radii[10 - value - 1] + radii[10 - value]) / 2 + half, y: 0 })
  const tens = Array.from({ length: 10 }, () => ({ x: 0, y: 0 }))
  const group = (position: Position, replace: { x: number; y: number }[] = []) => bout(position, [...replace, ...tens.slice(replace.length)])
  // The four 4x5 stages share `acrossSeconds` between them, `acrossHits` hits in all (spread from the first stage),
  // and the two first-shot runs take `proneSeconds` and `standingSeconds` to the fifth hit.
  const acrossStages = (acrossSeconds: number, acrossHits = 20): NationalTestStage[] => {
    let left = acrossHits
    return ACROSS_STAGES.map((position): NationalTestStage => {
      const hits = Math.min(5, left)
      left -= hits
      return { kind: 'across', position, seconds: acrossSeconds / 4, hits }
    })
  }
  const firstShot = (proneSeconds: number, standingSeconds: number): NationalTestStage[] => [
    { kind: 'firstShot', position: 'prone', seconds: proneSeconds, hits: 5 },
    { kind: 'firstShot', position: 'standing', seconds: standingSeconds, hits: 5 },
  ]
  const allStages = (acrossSeconds: number, proneSeconds: number, standingSeconds: number, acrossHits = 20) =>
    [...acrossStages(acrossSeconds, acrossHits), ...firstShot(proneSeconds, standingSeconds)]
  const pair = [group('prone'), group('standing')]

  ok('nt: the 4x5 order is prone, prone, standing, standing', ACROSS_STAGES.join() === 'prone,prone,standing,standing')

  const perfect = scoreNationalTest(pair, { stages: allStages(80, 60, 50) })
  ok('nt: precision is the plain ring total, out of 200, with no miss penalties', perfect.precision === 200 && scoreNationalTest([group('prone', [inRing(7)]), group('standing')], { stages: [] }).precision === 197)
  ok('nt: a perfect 4x5 is 200: twenty hits in 80 s', perfect.across === 200, String(perfect.across))
  ok('nt: a perfect first-shot set-up is 200: 60 s prone and 50 s standing', perfect.firstShot === 200, String(perfect.firstShot))
  ok('nt: a perfect test is 600 and an A standard', perfect.total === 600 && perfect.standard === 'A', JSON.stringify(perfect))
  ok('nt: each 4x5 miss costs 10, and each second over 80 costs 1', acrossScore(19, 80) === 190 && acrossScore(20, 95) === 185 && acrossScore(18, 100) === 160)
  ok('nt: faster than 80 s earns nothing extra', acrossScore(20, 60) === 200)
  ok('nt: first-shot is its two baselines less its two times', scoreNationalTest(pair, { stages: allStages(80, 100, 90) }).firstShot === (160 - 100) + (150 - 90))
  ok('nt: first-shot can be negative, and the total is not floored', (() => {
    const s = scoreNationalTest([], { stages: [...acrossStages(200, 0), ...firstShot(400, 400)] })
    return s.firstShot === (160 - 400) + (150 - 400) && s.total < 0
  })())
  ok('nt: standards sit at 480 and 510', standardFor(510) === 'A' && standardFor(509.9) === 'B' && standardFor(480) === 'B' && standardFor(479.9) === null)
  ok('nt: a retaken group replaces the first', (() => {
    const first = group('prone', [inRing(5)])
    const second = { ...group('prone'), shotAt: new Date(Date.now() + 1000).toISOString() }
    return scoreNationalTest([first, second, group('standing')], { stages: [] }).precision === 200
  })())

  ok('nt: each component scores as soon as it is done, with no standard until all are', (() => {
    const only4x5 = scoreNationalTest([], { stages: acrossStages(90, 18) })
    const onlyProne = scoreNationalTest([], { stages: [firstShot(100, 0)[0]] })
    return only4x5.across === 180 - 10 && only4x5.total === 170 && only4x5.standard === null && onlyProne.firstShot === 60 && onlyProne.total === 60
  })())
  ok('nt: a part-shot 4x5 does not score', scoreNationalTest([], { stages: acrossStages(90).slice(0, 3) }).across === 0)

  const none = { stages: [] as NationalTestStage[], proneBoutId: null, standingBoutId: null }
  const stages = allStages(80, 60, 50)
  const shotBoth = { proneBoutId: pair[0].id, standingBoutId: pair[1].id }
  const parts = (b: Bout[], t: Parameters<typeof testParts>[1]) => testParts(b, t)
  ok('nt: every shooting part is open from the start, and collecting is locked', (() => {
    const p = parts([], none)
    return p.prone === 'todo' && p.standing === 'todo' && p.across === 'todo' && p.firstShot === 'todo' && p.collect === 'locked'
  })())
  ok('nt: parts can be done in any order', (() => {
    const p = parts([], { ...none, standingBoutId: pair[1].id, stages: acrossStages(90) })
    return p.standing === 'done' && p.prone === 'todo' && p.across === 'done' && p.firstShot === 'todo'
  })())
  ok('nt: first-shot is partial with one position done', parts([], { ...none, stages: [firstShot(100, 0)[0]] }).firstShot === 'partial')
  ok('nt: collecting stays locked until every part is shot', parts([], { ...none, ...shotBoth, stages: acrossStages(90) }).collect === 'locked')
  ok('nt: once everything is shot the targets are to collect, then partial, then done', (
    parts([], { ...none, ...shotBoth, stages }).collect === 'todo' &&
    parts([pair[0]], { ...none, ...shotBoth, stages }).collect === 'partial' &&
    parts(pair, { ...none, ...shotBoth, stages }).collect === 'done'
  ))
  ok('nt: finishing early unlocks collecting, and only shot groups need collecting', (() => {
    const early = { ...none, proneBoutId: pair[0].id, finishedAt: new Date().toISOString() }
    return parts([], early).collect === 'todo' && parts([pair[0]], early).collect === 'done' && parts([], { ...none, finishedAt: 'x' }).collect === 'done'
  })())
  ok('nt: a group shot but not photographed reads as waiting for its photo, not unshot', (() => {
    const s = scoreNationalTest([pair[0]], { stages, proneBoutId: pair[0].id, standingBoutId: pair[1].id })
    return s.missing.length === 1 && s.missing[0] === 'standing target photo' && s.standard === null
  })())
  ok('nt: a group not yet shot is still precision, not a photo', scoreNationalTest([], { stages: [] }).missing.slice(0, 2).join() === 'prone precision,standing precision')
  ok('nt: a stage saved by an earlier version is ignored, not scored as NaN', (() => {
    const s = scoreNationalTest(pair, { stages: [...stages, { kind: 'single', position: 'prone', seconds: 99, hits: 9 } as never] })
    return Number.isFinite(s.total) && s.total === 600
  })())
  ok('nt: no allowance leaves the taps as they were', stageSecondsFromTaps([40, 85, 123, 165], 0).join() === '40,45,38,42')
  ok('nt: an allowance comes off every tap, so only the first stage loses it', stageSecondsFromTaps([40, 85, 123, 165], 3).join() === '37,45,38,42')
  ok('nt: a stage is never shorter than a tenth of a second', stageSecondsFromTaps([2, 2.5], 3).every((x) => x >= 0.1))
  ok('timeline: a bout shot between two others sits between them, whenever its photo comes', (() => {
    const at = (s: number) => new Date(Date.UTC(2026, 10, 3, 12, 0, s)).toISOString()
    const m = (id: string, s: number, comboId: string | null = null) => ({ kind: 'metal', id, workoutId: 'w', shotAt: at(s), position: 'prone', heartRate: 0, comboId, targetZone: null, hits: { alpha: true, bravo: true, charlie: true, delta: true, echo: true } }) as never
    const entries = [m('a', 0), m('c1', 100, 'c'), m('c2', 130, 'c'), m('z', 400)]
    const items = timeline(entries, [{ id: 'p', workoutId: 'w', shotAt: at(60), position: 'prone' }], null)
    const names = items.map((i) => ('pending' in i ? 'pending' : 'test' in i ? 'test' : 'rounds' in i.group ? 'combo' : (i.group as { id: string }).id))
    return names.join() === 'a,pending,combo,z'
  })())
  ok('time: a datetime-local value round-trips to the same minute, and an empty one is nothing', (() => {
    const iso = '2026-11-03T19:32:45.000Z'
    const back = fromLocalInput(toLocalInput(iso))
    return back !== null && Math.abs(new Date(back).getTime() - new Date(iso).getTime()) < 60_000 && fromLocalInput('') === null
  })())
  ok('nt: clock formats minutes and seconds', clock(125) === '2:05' && clock(0) === '0:00')
  ok('nt: only the test\'s own two bouts count, not other precision bouts in the session', (() => {
    const mine = [group('prone'), group('standing')]
    const stray = [bout('prone', [inRing(5), inRing(5)]), bout('standing', [inRing(4)])]
    const owned = testBouts({ proneBoutId: mine[0].id, standingBoutId: mine[1].id }, [...stray, ...mine])
    return owned.length === 2 && owned.every((b) => mine.includes(b)) && testBouts({ proneBoutId: null, standingBoutId: null }, [...stray, ...mine]).length === 0
  })())

}

// --- Workout templates.
{
  const when = (n: number) => new Date(Date.UTC(2026, 10, 3, 10, n)).toISOString()
  const prec = (position: Position, n: number) => ({ ...bout(position, [{ x: 0, y: 0 }]), shotAt: when(n) })
  const met = (position: Position, n: number): MetalBout => ({
    kind: 'metal', id: `m${n}`, workoutId: 'w', shotAt: when(n), position,
    hits: { alpha: true, bravo: true, charlie: true, delta: true, echo: true }, heartRate: 0, comboId: null, targetZone: null,
  })
  // Entered out of order on purpose: the steps follow the time shot.
  const entries = [met('standing', 4), prec('prone', 1), met('prone', 3), prec('standing', 2)]
  const steps = stepsFromEntries(entries)
  ok('template: steps follow the order the bouts were shot', JSON.stringify(steps.map((s) => `${s.kind}:${s.position}`)) === JSON.stringify(['precision:prone', 'precision:standing', 'metal:prone', 'metal:standing']))
  ok('template: nothing shot is zero steps done', stepsDone(steps, []) === 0)
  ok('template: steps are ticked off in order', stepsDone(steps, entries.slice(1, 2)) === 1 && stepsDone(steps, [prec('prone', 1), prec('standing', 2)]) === 2 && stepsDone(steps, entries) === 4)
  ok('template: an out-of-order bout does not count', stepsDone(steps, [prec('standing', 1)]) === 0)
  ok('template: an extra bout in between is left out, not fatal', stepsDone(steps, [prec('prone', 1), met('prone', 2), prec('standing', 3)]) === 2)
  ok('template: a shot whose target is not photographed yet still counts', (() => {
    const pending = pendingAsShot({ id: 'x', workoutId: 'w', shotAt: when(1), position: 'prone' })
    return stepsDone(steps, [pending]) === 1 && stepsDone(steps, [pending, pendingAsShot({ id: 'y', workoutId: 'w', shotAt: when(2), position: 'standing' })]) === 2
  })())
  ok('template: a session with pending targets saves them as precision steps', stepsFromEntries([pendingAsShot({ id: 'x', workoutId: 'w', shotAt: when(1), position: 'prone' }), met('prone', 2)]).map((s) => s.kind).join() === 'precision,metal')
  ok('template: a step is its position and kind', stepLabel({ kind: 'precision', position: 'prone' }) === 'Prone precision')
  const target = (position: Position, n: number, ringTotal: number) => ({ kind: 'precision' as const, position, shotAt: when(n), metrics: { ringTotal } })
  const test = [target('prone', 1, 90), target('prone', 2, 91), target('prone', 3, 92), target('standing', 4, 80), target('standing', 5, 81), target('standing', 6, 82)]
  ok('30/30: six targets of ten, prone first', summariseSteps(PRECISION_30_30.steps) === '3 × prone precision, 3 × standing precision')
  ok('30/30: all six targets total out of 600', testScoreText(PRECISION_30_30, test) === 'Score: 516 / 600')
  ok('30/30: part way through is a running total', testScoreText(PRECISION_30_30, test.slice(0, 2)) === 'Score so far: 181 / 200')
  ok('30/30: a shot target waiting for its photo adds nothing yet', testScoreText(PRECISION_30_30, [test[0], pendingAsShot({ id: 'p', workoutId: 'w', shotAt: when(2), position: 'prone' })]) === 'Score so far: 90 / 100')
  ok('30/30: an extra target after the six is not counted', testScoreText(PRECISION_30_30, [...test, target('standing', 7, 100)]) === 'Score: 516 / 600')
  ok('30/30: no score for another template', testScoreText({ name: 'Mine', steps: PRECISION_30_30.steps }, test) === null)
  const volume = VOLUME_STANDING_COMBOS.steps
  ok('combos: zero, one metal bout each way, then two standing combos of four', volume.map(stepLabel).join('|') === ['Zero', 'Prone metal', 'Standing metal', ...Array(4).fill('Standing metal, combo 1'), ...Array(4).fill('Standing metal, combo 2')].join('|'))
  ok('combos: the prone workout has prone combos', VOLUME_PRONE_COMBOS.steps.filter((s) => s.combo).every((s) => s.position === 'prone') && VOLUME_PRONE_COMBOS.steps.length === 11)
  ok('combos: the zero comes first', templateProgress(volume, [], false).next === 0)
  ok('combos: a confirmed zero moves to the first bout', templateProgress(volume, [], true).next === 1)
  ok('combos: an unconfirmed zero does not block the bouts, and stays unticked', (() => {
    const p = templateProgress(volume, [met('prone', 1)], false)
    return p.next === 2 && !p.done[0] && p.done[1]
  })())
  const inCombo = (n: number, comboId: string | null) => ({ ...met('standing', n), comboId })
  const shotCombos = [met('prone', 1), met('standing', 2), inCombo(3, 'one'), inCombo(4, 'one')]
  ok('combos: a later bout joins the combo already begun', comboIdFor(volume, shotCombos, 5) === 'one')
  ok('combos: the second combo starts fresh', comboIdFor(volume, [...shotCombos, inCombo(5, 'one'), inCombo(6, 'one')], 7) === null)
  ok('template: a session is named for the template and its date', (() => {
    const name = templateSessionName('Volume Prone Combos', when(0))
    return name.startsWith('Volume Prone Combos – ') && name.includes('2026')
  })())
  ok('template: a summary groups repeats', summariseSteps([...steps.slice(0, 2), { kind: 'metal', position: 'prone' }, { kind: 'metal', position: 'prone' }]) === 'Prone precision, standing precision, 2 × prone metal')
}

// Dry-fire timer
{
  const t0 = startTimer(IDLE_TIMER, 1000)
  ok('timer: idle is zero', elapsedMs(IDLE_TIMER, 5000) === 0)
  ok('timer: running counts from its start', elapsedMs(t0, 61_000) === 60_000)
  const paused = pauseTimer(t0, 61_000)
  ok('timer: pausing banks the time and stops counting', paused.runningSince === null && elapsedMs(paused, 999_000) === 60_000)
  ok('timer: resuming adds to what was banked', elapsedMs(startTimer(paused, 100_000), 130_000) === 90_000)
  ok('timer: starting a running timer changes nothing', startTimer(t0, 50_000) === t0)
  ok('timer: a clock set back never counts negative', elapsedMs(t0, 0) === 0)
  ok('timer: clock format', formatClock(0) === '0:00' && formatClock(65_000) === '1:05' && formatClock(3_725_000) === '1:02:05')
  ok('timer: under 30 s logs no minutes', minutesToLog(29_000) === 0)
  ok('timer: 30 s logs one minute, never zero', minutesToLog(30_000) === 1 && minutesToLog(89_000) === 1)
  ok('timer: minutes round to the nearest', minutesToLog(90_000) === 2 && minutesToLog(25 * 60_000 + 20_000) === 25)
}

// Range time
{
  ok('range time: seconds with a tenth', formatRangeTime(34.2) === '34.2 s' && formatRangeTime(5) === '5.0 s')
  ok('range time: a minute or more reads as m:ss.t', formatRangeTime(65.3) === '1:05.3' && formatRangeTime(120) === '2:00.0')
  ok('range time: the meta note is empty when untimed', rangeTimeNote(undefined) === '' && rangeTimeNote(0) === '')
  ok('range time: the meta note leads with a separator', rangeTimeNote(34.2) === ' · 34.2 s range')
}

// Metal summary (the shareable session and combo cards)
{
  const mbx = (id: string, at: number, missed: MetalTarget[], over: Partial<MetalBout> = {}): MetalBout => ({
    kind: 'metal', id, workoutId: 'w', shotAt: new Date(2026, 10, 14, 10, at).toISOString(), position: 'prone', heartRate: 0, comboId: null, targetZone: null,
    hits: Object.fromEntries(METAL_TARGETS.map((t) => [t, !missed.includes(t)])) as Record<MetalTarget, boolean>, ...over,
  })
  const bs = [
    mbx('a', 3, [], { heartRate: 150, rangeSeconds: 30 }),
    mbx('b', 1, ['bravo', 'echo'], { position: 'standing', heartRate: 160, rangeSeconds: 40.5 }),
    mbx('c', 2, ['alpha']),
  ]
  const sm = summariseMetal(bs)
  ok('metal summary: hits, shots and rate', sm.bouts === 3 && sm.shots === 15 && sm.hits === 12 && Math.abs(sm.hitRatePct - 80) < 1e-9)
  ok('metal summary: clean bouts are all five down', sm.clean === 1)
  ok('metal summary: prone against standing', sm.byPosition.length === 2 && sm.byPosition.find((p) => p.position === 'prone')!.bouts === 2 && Math.round(sm.byPosition.find((p) => p.position === 'standing')!.hitRatePct) === 60)
  ok('metal summary: a rate for each of the five targets', sm.byTarget.length === 5 && sm.byTarget[1].hitRatePct === 67 && sm.byTarget[2].hitRatePct === 100)
  ok('metal summary: heart rate and range time average only what was recorded', sm.avgHeartRate === 155 && sm.avgRangeSeconds === 35.3 && sm.timedBouts === 2 && sm.bestRangeSeconds === 30)
  const none = summariseMetal([mbx('d', 1, [])])
  ok('metal summary: untimed bouts have no range time or heart rate', none.avgHeartRate === null && none.avgRangeSeconds === null && none.bestRangeSeconds === null)
  ok('metal summary: nothing shot is a zero rate, not NaN', summariseMetal([]).hitRatePct === 0 && summariseMetal([]).bouts === 0)
  const sprintRace = summariseRace('sprint', [mbx('s2', 20, ['delta', 'echo'], { position: 'standing' }), mbx('s1', 10, [])])
  ok('race summary: stages in the order shot, hits and misses', sprintRace.stages.map((b) => b.id).join() === 's1,s2' && sprintRace.hits === 8 && sprintRace.misses === 2)
  ok('race summary: a sprint miss is a penalty loop', sprintRace.penalty === '2 penalty loops' && !sprintRace.cleanShoot)
  ok('race summary: an individual miss is a penalty minute', summariseRace('individual', [mbx('i', 1, ['alpha'])]).penalty === '1 penalty minute')
  ok('race summary: a stage count against the format', sprintRace.expectedStages === 2 && sprintRace.complete && !summariseRace('individual', [mbx('i', 1, [])]).complete)
  ok('race summary: nothing missed is clean shooting', summariseRace('sprint', [mbx('c', 1, [])]).cleanShoot && summariseRace('sprint', [mbx('c', 1, [])]).penalty === 'Clean shooting')
  ok('race summary: no stages is not a clean race', !summariseRace('sprint', []).cleanShoot)
  const inCombo = (id: string, at: number, combo: string | null) => mbx(id, at, [], { comboId: combo, targetZone: combo ? 3 : null })
  ok('single combo: a session that is one combo, of any number of bouts', singleCombo([inCombo('x2', 2, 'c1'), inCombo('x1', 1, 'c1')])?.rounds.map((b) => b.id).join() === 'x1,x2' && singleCombo([inCombo('x1', 1, 'c1')])?.zone === 3)
  ok('single combo: two combos, or a combo and a standalone bout, is not one', singleCombo([inCombo('a', 1, 'c1'), inCombo('b', 2, 'c2')]) === null && singleCombo([inCombo('a', 1, 'c1'), inCombo('b', 2, null)]) === null)
  ok('single combo: standalone bouts and an empty session are not a combo', singleCombo([inCombo('a', 1, null)]) === null && singleCombo([]) === null)
  // A posted snapshot (club feed) read back as bouts
  const snap = {
    name: 'Tuesday', startedAt: '2026-11-14T15:00:00Z', raceType: null, zone: 3,
    bouts: [
      { position: 'prone' as const, hits: [true, true, true, true, true], rangeSeconds: 31.4, shotAt: '2026-11-14T15:10:00Z' },
      { position: 'standing' as const, hits: [true, false, true, true, false], rangeSeconds: null, shotAt: '2026-11-14T15:12:00Z' },
    ],
  }
  const back = postedBouts(snap)
  ok('post: a snapshot reads back as bouts with hits per target', back.length === 2 && back[0].hits.echo === true && back[1].hits.bravo === false && back[1].hits.charlie === true)
  ok('post: heart rate is never in a snapshot, range time only when timed', back[0].heartRate === 0 && back[0].rangeSeconds === 31.4 && back[1].rangeSeconds === undefined)
  ok('post: a combo headline', postedHeadline('combo', snap).title === 'Zone 3 Combo' && postedHeadline('combo', snap).detail === '8/10 · 80% · 2 bouts')
  ok('post: a metal session headline', postedHeadline('metal', { ...snap, zone: null }).title === 'Metal session' && postedHeadline('metal', { ...snap, zone: null }).detail.endsWith('2 bouts'))
  ok('post: a race headline names the format and what the misses cost', postedHeadline('metal', { ...snap, zone: null, raceType: 'sprint' }).title === 'Sprint' && postedHeadline('metal', { ...snap, zone: null, raceType: 'sprint' }).detail === '8/10 · 2 penalty loops')
  ok('metal summary: combo rounds come back in the order shot', comboRounds(bs).map((b) => b.id).join('') === 'bca')
}


// --- How a session felt, and what was noticed on a bout.
{
  ok('feel: tags read back keep only known ones', cleanTags(['rushed', 'nonsense', 3, 'wind']).join() === 'rushed,wind' && cleanTags(null).length === 0)
  ok('feel: every tag has a label, and ids are unique', BOUT_TAGS.every((t) => t.label) && new Set(BOUT_TAGS.map((t) => t.id)).size === BOUT_TAGS.length)
  ok('feel: tags read as a short lower-case line', tagsText(['rushed', 'breathing-off']) === 'rushed it, breathing off' && tagsText(undefined) === '')
  ok('feel: a check-in keeps only ratings 1 to 3', JSON.stringify(cleanCheckin({ energy: 3, head: 7, hold: 'x' })) === '{"energy":3}')
  ok('feel: an empty or skipped check-in reads as none', cleanCheckin({}) === null && cleanCheckin(null) === null)
  ok('feel: a check-in reads naturally in History', checkinText({ energy: 3, head: 1, hold: 2 }) === 'Energy: tired · Head: calm · Hold: OK' && checkinText(null) === '')
}

// --- Athlete feedback: "not me", checks and drill verdicts, the way a coach would use them.
{
  const allDrills = new Set(DRILLS.map((d) => d.id))
  const alts = Object.values(DIFFERENTIALS).flatMap((d) => d!.alternatives)
  ok('differentials: every alternative names real drills', alts.every((a) => a.drills.every((id) => allDrills.has(id))))
  ok('differentials: an alternative with no drill has a cause or a note', alts.filter((a) => a.drills.length === 0).every((a) => a.cause || a.note))
  ok('differentials: at most four alternatives a finding', Object.values(DIFFERENTIALS).every((d) => d!.alternatives.length <= 4))
  ok('differentials: every check answer points at the first read, an alternative, or nothing', Object.values(DIFFERENTIALS).every((d) =>
    !d!.check || d!.check.answers.every((a) => a.points === null || a.points === 'first' || d!.alternatives.some((x) => x.id === a.points))))
  ok('differentials: prone-only causes are not offered standing', !alternativesFor('vertical_stringing', 'standing').some((a) => a.id === 'sling') && alternativesFor('vertical_stringing', 'prone').some((a) => a.id === 'sling'))
  ok('differentials: a check drops answers for causes not offered', !checkFor('vertical_stringing', 'standing')!.answers.some((a) => a.points === 'sling'))

  const f: Finding = { id: 'trigger_bias', title: 'Group pulling low and left prone', evidence: '', cause: '', severity: 'priority', confidence: 0.6, sampleSize: 6, position: 'prone' }
  const t0 = Date.parse('2026-11-01T10:00:00Z')
  let n = 0
  const ev = (verdict: FeedbackEvent['verdict'], detail: string | null, at: number, extra: Partial<FeedbackEvent> = {}): FeedbackEvent => ({
    id: String(++n), kind: 'finding', ref: 'trigger_bias', position: 'prone', verdict, detail, confidence: 0.6, createdAt: new Date(at).toISOString(), ...extra,
  })
  const day = 86400_000

  ok('feedback: nothing said leaves a finding open and unchanged', assessFinding(f, [], t0).status === 'open' && assessFinding(f, [], t0).confidence === 0.6)
  const agreed = assessFinding(f, [ev('agree', null, t0)], t0)
  ok('feedback: "sounds like me" lifts confidence a little', agreed.status === 'agreed' && agreed.confidence > 0.6 && agreed.confidence < 0.75)
  ok('feedback: a position the answer was not about is untouched', assessFinding({ ...f, position: 'standing' }, [ev('agree', null, t0)], t0).status === 'open')

  const notMe = assessFinding(f, [ev('not-me', 'steer', t0)], t0 + day)
  ok('feedback: "not me" keeps the finding, set aside, with less confidence', notMe.status === 'dismissed' && Math.abs(notMe.confidence - 0.4) < 1e-9)
  ok('feedback: the picked cause replaces the first read', notMe.alternative?.id === 'steer' && notMe.altConfirmed === false)

  const plan0 = planWithFeedback([assessFinding(f, [], t0)], [])
  const plan1 = planWithFeedback([notMe], [])
  ok('feedback: with no answers, the first read\'s drills lead', plan0[0]?.drill.id === 'ball-and-dummy' || plan0[0]?.drill.id === 'plateau-trigger')
  ok('feedback: after "not me", the picked cause\'s drills lead, with the athlete\'s reason', plan1[0]?.drill.id === 'npa-check' && plan1[0].reason.includes('had to steer the rifle on'))

  const unknown = assessFinding(f, [ev('not-me', 'unknown', t0)], t0 + day)
  ok('feedback: "don\'t know" sets it aside with no replacement', unknown.status === 'dismissed' && !unknown.alternative)

  const confirmed = assessFinding(f, [ev('check', 'dips', t0)], t0)
  ok('feedback: a check that confirms the first read marks it confirmed', confirmed.status === 'confirmed' && confirmed.confidence > agreed.confidence)
  const weakCheck = assessFinding(f, [ev('check', 'jumps-dry', t0)], t0)
  ok('feedback: a weak check only counts as agreeing', weakCheck.status === 'agreed')
  const checkAlt = assessFinding(f, [ev('check', 'still', t0)], t0)
  ok('feedback: a check that points elsewhere switches to that cause, confirmed', checkAlt.status === 'dismissed' && checkAlt.alternative?.id === 'steer' && checkAlt.altConfirmed === true)

  const overturned = assessFinding(f, [ev('not-me', 'steer', t0), ev('check', 'dips', t0 + day)], t0 + 2 * day)
  ok('feedback: a check pointing back at a dismissed finding re-asks at once', overturned.status === 'reask' && !!overturned.reaskReason)

  const soon = assessFinding({ ...f, confidence: 0.9 }, [ev('not-me', 'steer', t0)], t0 + 10 * day)
  ok('feedback: stronger data does not re-ask within 30 days', soon.status === 'dismissed')
  const later = assessFinding({ ...f, confidence: 0.9 }, [ev('not-me', 'steer', t0)], t0 + 31 * day)
  ok('feedback: stronger data re-asks after 30 days', later.status === 'reask')
  const same = assessFinding(f, [ev('not-me', 'steer', t0)], t0 + 60 * day)
  ok('feedback: time alone never re-asks', same.status === 'dismissed')

  const drillNo = (id: string, at: number): FeedbackEvent => ({ id: String(++n), kind: 'drill', ref: id, position: null, verdict: 'not-helped', detail: null, confidence: null, createdAt: new Date(at).toISOString() })
  const altFailed = assessFinding(f, [ev('not-me', 'steer', t0), drillNo('npa-check', t0 + day), drillNo('position-build', t0 + 2 * day)], t0 + 31 * day)
  ok('feedback: re-asks after 30 days when the picked cause\'s drills did not help', altFailed.status === 'reask' && altFailed.reaskReason!.includes('didn'))

  const twice = assessFinding({ ...f, confidence: 0.9 }, [ev('not-me', 'steer', t0), ev('not-me', 'grip', t0 + day)], t0 + 90 * day)
  ok('feedback: "not me" twice stays set aside for good', twice.status === 'dismissed' && twice.final === true)
  ok('feedback: "sounds like me" after "not me" brings it back', assessFinding(f, [ev('not-me', 'steer', t0), ev('agree', null, t0 + day)], t0 + 2 * day).status === 'agreed')

  const helped: FeedbackEvent = { ...drillNo('ball-and-dummy', t0), verdict: 'helped' }
  const base = planWithFeedback([assessFinding(f, [], t0)], [])
  const top = base[0].drill.id
  const down = planWithFeedback([assessFinding(f, [], t0)], [drillNo(top, t0)])
  ok('feedback: a drill that did not help drops, and the next takes its place', down[0].drill.id !== top && down.some((r) => r.drill.id === top))
  const up = planWithFeedback([assessFinding(f, [], t0)], [helped])
  ok('feedback: a drill that helped stays at or near the top', up.findIndex((r) => r.drill.id === 'ball-and-dummy') <= base.findIndex((r) => r.drill.id === 'ball-and-dummy'))
}

// --- Training week: suggestions sized to the athlete's time, never to days.
{
  ok('week: frequency text reads as times a week', sessionsPerWeek('2–3× per week, dry') === 3 && sessionsPerWeek('3× per week, dry') === 3 && sessionsPerWeek('1–2× per week') === 2)
  ok('week: no weekly count reads as once, and counts are capped', sessionsPerWeek('Every live session') === 1 && sessionsPerWeek('4-week block') === 1 && sessionsPerWeek('5× per week') === 3)
  ok('week: minutes read naturally', formatMinutes(30) === '30 min' && formatMinutes(60) === '1 h' && formatMinutes(90) === '1 h 30 min')

  const drill = (id: string) => DRILLS.find((d) => d.id === id)!
  const rec = (id: string, score = 1) => ({ drill: drill(id), reason: 'test', score })
  const total = (as: { drill: { minutes: number }; sessions: number }[]) => as.reduce((n, a) => n + a.drill.minutes * a.sessions, 0)

  const none = suggestWeek([], { homeMinutes: 60, rangeMinutes: 60 })
  ok('week: no findings yet gives foundation drills', none.foundations && none.home.length > 0 && none.range.some((a) => a.drill.id === 'zero-check'))

  const recs = [rec('hold-build'), rec('range-entry'), rec('balance-ladder'), rec('breathing-pause'), rec('npa-check'), rec('combo-intervals')]
  const small = suggestWeek(recs, { homeMinutes: 30, rangeMinutes: 0 })
  ok('week: 30 min at home fits inside 30 min', total(small.home) <= 30 && small.range.length === 0)
  ok('week: the top drill is never dropped for a lower one', small.home[0]?.drill.id === 'hold-build')
  ok('week: live drills stay off the home list', small.home.every((a) => a.drill.dryFire))

  const big = suggestWeek(recs, { homeMinutes: 120, rangeMinutes: 120 })
  ok('week: neither place goes over its budget', total(big.home) <= 120 && total(big.range) <= 120)
  ok('week: spare time is what is left', big.spare.homeMinutes === 120 - total(big.home) && big.spare.rangeMinutes === 120 - total(big.range))
  ok('week: at most three drills in a place', big.home.length <= 3 && big.range.length <= 3)
  ok('week: no drill twice across home and range', new Set([...big.home, ...big.range].map((a) => a.drill.id)).size === big.home.length + big.range.length)
  ok('week: no drill more often than it asks for', [...big.home, ...big.range].every((a) => a.sessions <= sessionsPerWeek(a.drill.frequency)))
  ok('week: range time goes to live drills first', big.range[0]?.drill.id === 'range-entry')

  const rangeOnly = suggestWeek(recs, { homeMinutes: 0, rangeMinutes: 60 })
  ok('week: with no home time, dry drills can use spare range time', rangeOnly.home.length === 0 && rangeOnly.range.some((a) => a.drill.dryFire))
  ok('week: a drill too long for the budget is left out', !suggestWeek([rec('combo-intervals')], { homeMinutes: 0, rangeMinutes: 30 }).range.length)

  const old = { ...({} as Bout), shotAt: '2026-01-01T10:00:00Z' } as Bout
  const w = precisionWindow([old], Date.parse('2026-11-15T10:00:00Z'))
  ok('advice window: after a long break it falls back to the last bouts and says how long', w.stale && w.recent.length === 1 && w.daysSince > 300)
}

// The trained hole-finding model: the parts that do not need the network
{
  const face = faceById('issf-50m')
  const view = viewFor(face)
  ok('hole model: the view of the ISSF 50 m target is 667 px square at 4 px per mm', view.size === 667 && PX_PER_MM === 4 && Math.abs(view.outerMm - 77.25) < 1)

  // The plane to photo conversion is the inverse of the app's own photo to plane conversion.
  const W = 1400
  const fit = { cx: 0.47 * W, cy: 0.52 * W, semiMajor: 0.22 * W, semiMinor: 0.17 * W, rotationDeg: 24 }
  const bull = { id: 'b', holes: [], centre: { x: fit.cx / W, y: fit.cy / W }, semiMajor: fit.semiMajor / W, semiMinor: fit.semiMinor / W, rotationDeg: fit.rotationDeg }
  const back = [[12, -20], [-33.5, 41], [0, 0], [60, 5]].map(([X, Y]) => {
    const p = planeToPhoto(X, Y, fit, face.blackMm)
    const q = toTargetPlane({ x: p.x / W, y: p.y / W }, bull, face.blackMm)
    return Math.hypot(q.x - X, q.y - Y)
  })
  ok('hole model: plane to photo undoes photo to plane', Math.max(...back) < 1e-6)

  // Peaks: a blob in a quiet heatmap is one hole, at its centre; a faint blob is nothing; two blobs are two holes.
  const cols = 40
  const logits = new Float32Array(cols * cols).fill(-6)
  const blob = (cx: number, cy: number, peak: number) => {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) logits[(cy + dy) * cols + cx + dx] = peak - Math.hypot(dx, dy) * 1.2
  }
  blob(10, 12, 4)
  blob(30, 25, 3)
  blob(20, 5, -0.5)
  const pk = findPeaks(logits, cols, cols, cols)
  ok('hole model: two real blobs are found, the faint one is not', pk.length === 2 && pk[0].score > pk[1].score)
  ok('hole model: a peak sits at the centre of its blob, in rectified pixels', Math.abs(pk[0].u - 10.5 * STRIDE) < 0.5 && Math.abs(pk[0].v - 12.5 * STRIDE) < 0.5)

  // Outside the outermost ring is margin, not target; a known shot count keeps the strongest.
  const c = view.size / 2
  const inside = { u: c + 30 * PX_PER_MM, v: c, score: 0.9 }
  const second = { u: c - 20 * PX_PER_MM, v: c + 10 * PX_PER_MM, score: 0.7 }
  const margin = { u: c + (view.outerMm + 6) * PX_PER_MM, v: c, score: 0.95 }
  ok('hole model: a detection in the margin is dropped', onTarget([margin, inside, second], view).length === 2)
  ok('hole model: with the shot count known only the strongest are kept', onTarget([margin, inside, second], view, 1).length === 1 && onTarget([margin, inside, second], view, 1)[0] === inside)
  const centre = peakToPhoto({ u: c, v: c, score: 1 }, view, fit, face.blackMm)
  ok('hole model: the middle of the view is the middle of the aiming mark', Math.hypot(centre.x - fit.cx, centre.y - fit.cy) < 1e-6)

  // The network's input is padded to a multiple of 8 by repeating the edge, and scaled.
  const g = new Float32Array(10 * 10).fill(25)
  g[9 * 10 + 9] = 225
  const inp = modelInput(g, 10)
  ok('hole model: input is padded to a multiple of 8 and scaled', inp.width === 16 && inp.height === 16 && Math.abs(inp.data[0] - (25 / 255 - 0.5) / 0.25) < 1e-6 && Math.abs(inp.data[15 * 16 + 15] - (225 / 255 - 0.5) / 0.25) < 1e-6)

  // Luminance is stretched so the black reads about 25 and the paper about 225, in whole levels.
  const lum = new Float32Array(30 * 30)
  for (let i = 0; i < lum.length; i++) lum[i] = i % 2 === 0 ? 60 : 180
  normalise(lum, 30)
  ok('hole model: luminance is normalised to whole levels between about 25 and 225', lum.every((v) => Number.isInteger(v)) && Math.min(...lum) >= 0 && Math.max(...lum) <= 255 && Math.abs(Math.min(...lum) - 25) < 12 && Math.abs(Math.max(...lum) - 225) < 12)
}

// Race date and laps
{
  ok('race: a sprint is 3 laps, the others 5', raceLaps('sprint') === 3 && raceLaps('individual') === 5 && raceLaps('pursuit') === 5 && raceLaps('mass-start') === 5)
  ok('race: the course is the lap times the laps, and reads back as the lap', courseKmFor(2.5, 'sprint') === 7.5 && courseKmFor(2.5, 'individual') === 12.5 && lapKm(7.5, 'sprint') === 2.5 && lapKm(courseKmFor(3.33, 'sprint'), 'sprint') === 3.33 && courseKmFor(null, 'sprint') === null && lapKm(null, 'sprint') === null)
  ok('race: laps show as count and length', formatLaps(7.5, 'sprint') === '3 × 2.5 km' && formatLaps(null, 'sprint') === '')
  ok('race: course length reads and shows in kilometres', parseKm('7.5') === 7.5 && parseKm(' 12,5 ') === 12.5 && parseKm('') === null && formatKm(7.5) === '7.5 km' && formatKm(10) === '10 km' && formatKm(null) === '')
  ok('race: nonsense course lengths are refused', parseKm('abc') === undefined && parseKm('0') === undefined && parseKm('-3') === undefined && parseKm('500') === undefined)
  const stage = (id: string, shotAt: string): MetalBout => ({ kind: 'metal', id, workoutId: 'r', shotAt, position: 'prone', heartRate: 0, comboId: null, targetZone: null, hits: Object.fromEntries(METAL_TARGETS.map((t) => [t, true])) as Record<MetalTarget, boolean> })
  const moved = shiftStageTimes([stage('a', '2026-12-07T18:05:00.000Z'), stage('b', '2026-12-07T18:15:00.000Z')], '2026-12-07T18:00:00.000Z', '2026-12-05T17:00:00.000Z')
  ok('race: changing the date moves the stages by as much, keeping their order', moved[0].shotAt === '2026-12-05T17:05:00.000Z' && moved[1].shotAt === '2026-12-05T17:15:00.000Z' && moved.every((b) => b.timeSource === 'entered'))
  ok('race: an unchanged date moves nothing', shiftStageTimes([stage('a', '2026-12-07T18:05:00.000Z')], '2026-12-07T18:00:00.000Z', '2026-12-07T18:00:00.000Z').length === 0)
  const now = Date.parse('2026-12-07T20:00:00.000Z')
  ok('race: a stage added to an old race takes the race date, in stage order', pastStageTime('2026-12-05T17:00:00.000Z', 0, now) === '2026-12-05T17:00:00.000Z' && pastStageTime('2026-12-05T17:00:00.000Z', 3, now) === '2026-12-05T17:03:00.000Z')
  ok('race: a race happening now keeps the moment of entry', pastStageTime('2026-12-07T18:00:00.000Z', 1, now) === undefined)
}

// Journal articles in the library
{
  ok('articles: every listed article links to the IBU and has a known topic', ARTICLES.length >= 31 && ARTICLES.every((a) => a.url.startsWith('https://www.ibuacademy.com/') && a.tags.length > 0 && a.tags.every((t) => (ARTICLE_TAGS as readonly string[]).includes(t))))
  ok('articles: newest issue first', ARTICLES.every((a, i) => i === 0 || ARTICLES[i - 1].month >= a.month))
  const made = articlesFrom([
    { number: 7, date: '2026-11', added: '2026-12-01', articles: [{ title: 'New one', url: 'https://www.ibuacademy.com/x', tags: ['shooting', 'made-up'] }, { title: 'Elsewhere', url: 'https://example.com/x' }, { title: 'No link' }] },
    { number: 6, date: '2026-06', added: '2026-10-17', articles: [{ title: 'Old one', url: 'https://www.ibuacademy.com/y' }] },
  ])
  ok('articles: a link off the IBU site, or no link, is left out; unknown topics are dropped', made.length === 2 && made[0].title === 'New one' && made[0].tags.join() === 'shooting')
  const today = new Date('2026-12-08T12:00:00Z')
  ok('articles: a missing link is built from the DOI and the issue', articlesFrom([{ number: 6, date: '2026-06', path: 'issue-6-june-2026', articles: [{ title: 'By DOI', doi: '10.71006/VDOL4813' }] }])[0]?.url === 'https://www.ibuacademy.com/science/journal/issue-6-june-2026/article/journal-article-10.71006VDOL4813')
  ok('articles: only recent additions are news', newArticles(made, null, today).map((a) => a.title).join() === 'New one')
  ok('articles: what has been seen is not news again', newArticles(made, '2026-12-01', today).length === 0)
  ok('articles: an old addition stops being news', newArticles(made, null, new Date('2027-03-01T00:00:00Z')).length === 0)
  ok('articles: an issue reads as its number and month', issueLabel(made[0]).startsWith('Issue 7 · '))
}

// Instrumentation: what may leave the phone, and the waiting queue
{
  const s = scrub('Failed https://x.supabase.co/rest/v1/workouts?athlete_id=eq.9207e02d-4233-46b4-ac69-71f327f0e785 for a@b.com eyJhbGciOiJIUzI1NiJ9.payload.sig')
  ok('telemetry: query strings, ids, emails and tokens are removed', !s.includes('?') && !s.includes('9207e02d') && !s.includes('a@b.com') && !s.includes('eyJ') && s.includes('/rest/v1/workouts'))
  ok('telemetry: a detail is kept short', scrub('x'.repeat(900)).length === 200)
  const ev = (detail: string): AppEvent => ({ kind: 'error', detail, at: '2026-12-08T00:00:00Z' })
  ok('telemetry: the same fault back to back is queued once', enqueue([ev('a')], ev('a')).length === 1 && enqueue([ev('a')], ev('b')).length === 2)
  let q: AppEvent[] = []
  for (let i = 0; i < 80; i++) q = enqueue(q, ev(String(i)))
  ok('telemetry: the queue is capped, keeping the newest', q.length === 50 && q[49].detail === '79' && q[0].detail === '30')
}

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`)
if (failures > 0) process.exit(1)
