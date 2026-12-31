/** Shooting position. Biathlon uses two, with very different target sizes. */
export type Position = 'prone' | 'standing'

/** A point in the target plane, millimetres, origin at the aiming-mark centre.
 *  +x is right, +y is UP (so the maths reads like a target, not like a canvas). */
export interface Point {
  x: number
  y: number
}

/** One detected hole, in normalised image coordinates (0..1, y down). */
export interface ImagePoint {
  x: number
  y: number
}

/** An aiming mark ("bull") found in the photo, plus the holes belonging to it.
 *  Biathlon zeroing targets are often five separate bulls with one shot each;
 *  a plain grouping target is a single bull with five shots. Both are this shape. */
export interface Bull {
  id: string
  /** Centre of the aiming mark, normalised image coords. */
  centre: ImagePoint
  /** Aiming mark as seen by the camera. A circle photographed off-axis is an
   *  ellipse; the ratio of the axes is what lets us undo the perspective. */
  semiMajor: number
  semiMinor: number
  /** Rotation of the major axis, degrees clockwise from image +x. */
  rotationDeg: number
  holes: ImagePoint[]
}

/** What the vision pass returns before the athlete corrects it. */
export interface Detection {
  bulls: Bull[]
  /** Free-text note from the model about image quality, occlusion, etc. */
  notes: string
  /** Model's own confidence that every hole was found, 0..1. */
  confidence: number
}

/**
 * A printed target face.
 *
 * The black aiming area is the calibration reference — it is the largest
 * feature with a known size that a camera can find reliably, so every
 * millimetre in this app is derived from its diameter.
 */
export interface TargetFace {
  id: string
  name: string
  /** Diameter of the solid black aiming area, mm. The ruler for everything. */
  blackMm: number
  /** Diameter of the ten ring, mm. */
  tenRingMm: number
  /** Radial gap between one ring line and the next, mm. */
  ringSpacingMm: number
  /** Lowest scoring ring printed on the face. */
  lowestRing: number
  /** Diameter of the inner ten, mm, used to break ties. Zero if not printed. */
  innerTenMm: number
  note: string
}

export const TARGET_FACES: TargetFace[] = [
  {
    id: 'issf-50m',
    name: 'ISSF 50 m rifle',
    blackMm: 112.4,
    tenRingMm: 10.4,
    ringSpacingMm: 8,
    lowestRing: 1,
    innerTenMm: 5,
    note: 'The standard 50 m precision face. Rings 4 to 10 sit inside the black.',
  },
  {
    id: 'issf-10m-air',
    name: 'ISSF 10 m air rifle',
    blackMm: 30.5,
    tenRingMm: 0.5,
    ringSpacingMm: 2.5,
    lowestRing: 1,
    innerTenMm: 0,
    note: 'For indoor air training. The rings are small enough that a photo cannot always separate them.',
  },
]

export const faceById = (id: string): TargetFace =>
  TARGET_FACES.find((f) => f.id === id) ?? TARGET_FACES[0]

/** One shot's ring value under the inward-gauge rule. */
export interface RingScore {
  /** 10 down to 1, or 0 for a shot outside the lowest ring. */
  value: number
  /** True when the hole is inside the inner ten. */
  innerTen: boolean
  /** Distance from centre to the nearest edge of the hole, mm. */
  edgeDistance: number
  /**
   * True when measurement error could move the shot into an adjacent ring.
   * Worth checking the paper with a gauge before believing the number.
   */
  borderline: boolean
}

/** A single shot after calibration into target-plane millimetres. */
export interface Shot {
  /** 1-based firing order, as far as we can tell. */
  order: number
  /** Offset from the aiming-mark centre, mm. */
  mm: Point
  /** Which bull it came from (for multi-bull targets). */
  bullId: string
}

/** Clock position the wind blows FROM, facing the target: 12 is a headwind,
 *  6 a tailwind, 3 and 9 full crosswind from the right and left. Meaningless
 *  when wind is 'none'. */
export type WindDirection = '12' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | '11'

export type Wind = 'none' | 'light' | 'moderate' | 'strong'

/** Conditions worth recording on one bout, because they explain a lot of bad
 *  groups. Wind lives on the Workout instead — it doesn't change bout to
 *  bout inside one session, so it is entered once, not retyped every time. */
export interface Context {
  /** Did the athlete ski in, or shoot cold off the mat? */
  skiedIn: boolean
  /** Free notes: ammo lot, rifle, how it felt. */
  notes: string
  /** What the athlete noticed on this bout. Absent or empty when nothing was tagged. */
  tags?: BoutTag[]
}

/** What an athlete can tag a bout with: what they noticed as they shot it. Labels
 *  and what each points at are in sessionFeel.ts. */
export type BoutTag =
  | 'jerked-trigger' | 'rushed' | 'held-too-long' | 'breathing-off' | 'steered'
  | 'arrived-hot' | 'distracted' | 'wind' | 'felt-good'

/** 1 good, 2 OK, 3 rough. */
export type FeelRating = 1 | 2 | 3

/** How a session felt, asked when it is finished. Each row can be skipped. */
export interface Checkin {
  energy?: FeelRating
  head?: FeelRating
  hold?: FeelRating
}

/**
 * What a bout has to be scored against.
 *
 * The face and the bullet are properties of the bout, because the shot
 * coordinates were measured against that face's black. The click value is a
 * property of the rifle, so it comes from settings and a later calibration
 * corrects the advice on every past bout.
 */
export interface ScoringContext {
  faceId: string
  bulletDiameterMm: number
  mmPerClick: number
}

/** One precision bout: five or ten shots at one position, from one photo,
 *  scored against printed rings. Belongs to a Workout. */
export interface Bout {
  kind: 'precision'
  id: string
  /** The workout this bout was shot as part of. */
  workoutId: string
  /** ISO timestamp. */
  shotAt: string
  timeSource?: TimeSource
  position: Position
  /** The face this was shot on. Fixed at capture; changing settings later
   *  must not rescore old paper against a target it was never shot at. */
  targetFaceId: string
  /** Bullet diameter used for the inward gauge, mm. Also fixed at capture. */
  bulletDiameterMm: number
  /** How many shots this bout was set up for: 5 for a normal bout, 10 for a
   *  precision test. A hint to the reader and to vision detection, not
   *  enforced — the actual count is whatever ends up in `shots`. Bouts saved
   *  before this existed have no value, so read it as `?? 5`. */
  expectedShots?: number
  /** Storage path of the photo, without extension — `<path>.jpg` is the
   *  full image, `<path>-thumb.jpg` the list thumbnail. Null once the
   *  athlete has deleted the photos but kept the scored bout. */
  imagePath: string | null
  shots: Shot[]
  /** The aiming-circle fit and hole positions in the photo (normalised image
   *  coordinates), as the athlete confirmed them. Lets a photo be used as an
   *  exact training example. Bouts saved before this existed have none. */
  bulls?: Bull[]
  context: Context
  /** Millimetres per normalised image unit, derived at calibration time. */
  mmPerUnit: number
  /** Metrics, computed once and cached so history views stay cheap. */
  metrics: BoutMetrics
}

/**
 * One metal bout: the biathlon range itself, five falling targets, prone or
 * standing. There is no photo and no shot position — a miss is a miss,
 * wherever on the plate it landed — so this cannot feed the shape-based
 * coaching diagnostics a precision bout can. What it tracks instead is hit
 * rate over time, which is the number that actually decides a race.
 */
/** The five metal targets, left to right as the shooter sees them downrange —
 *  standard biathlon call signs. */
export type MetalTarget = 'alpha' | 'bravo' | 'charlie' | 'delta' | 'echo'

/** How a bout's `shotAt` came to be. 'live': stamped as it happened (when the bout was opened, or
 *  when the athlete said "shot"). 'entered': set by hand afterwards. Absent on bouts saved before
 *  this was recorded, whose time is when they were saved. Matching a heart-rate stream to a bout
 *  should trust 'live' most and 'entered' and absent least. */
export type TimeSource = 'live' | 'entered'

export interface MetalBout {
  kind: 'metal'
  id: string
  workoutId: string
  shotAt: string
  timeSource?: TimeSource
  position: Position
  /** Which of the five targets fell (were hit), left to right. Recorded per
   *  target rather than as a bare count so a pattern — a target that keeps
   *  getting missed — can actually be found later. */
  hits: Record<MetalTarget, boolean>
  /** Heart rate coming off the range/ski, bpm. 0 = not recorded. Matters
   *  more here than on a precision bout — cold-vs-raced heart rate is
   *  exactly what separates a calm-range hit rate from a race one. */
  heartRate: number
  /** Range time in seconds (tenths kept): from setting up on the mat, through the shooting, to
   *  leaving it. Absent when the bout was not timed. */
  rangeSeconds?: number
  /** Ties this bout to others fired in the same ski-shoot combo — a
   *  repeated interval session (ski a loop, shoot, repeat) — so they read
   *  together as one round-by-round set instead of loose entries. Null for
   *  a standalone metal bout. */
  comboId: string | null
  /** The combo's target heart-rate zone, 1-8, chosen once when the combo
   *  starts and copied onto every round added to it. Whatever the athlete's
   *  own zones mean to them — this app doesn't know their bpm boundaries,
   *  so it only ever stores and shows the number, never checks heartRate
   *  against it. Null for a standalone metal bout, or a combo with no target
   *  set. */
  targetZone: number | null
  /** What the athlete noticed on this bout. Absent or empty when nothing was tagged. */
  tags?: BoutTag[]
}

/**
 * One shot from a sensor session: the optical dry-fire target, five targets Alpha
 * to Echo, scored hit or miss. Millimetres are at the 5 m scale of that target,
 * +x right, +y up, origin at Charlie; ten times that is the 50 m range.
 */
export interface SensorShot {
  /** 1-based within the session. */
  n: number
  x: number
  y: number
  hit: boolean
  /** The nearest target: 0 Alpha ... 4 Echo. */
  target: number
  /** When the shot was fired, ms since the session began. */
  t: number
  /** The way from the previous shot (or the start of shooting) to this one: how long, how far
   *  the rifle travelled along the straightened route, and the straight-line distance, ms and mm. */
  legMs: number
  legPath: number
  legStraight: number
  /** That route simplified to a few points, [x, y] in mm. */
  route: [number, number][]
  /** How much the aim wandered in the second before the pull (RMS from its own median, mm), if there
   *  were enough samples to say. */
  hold: number | null
  /** The mean aim speed in that second, mm/s. */
  speed: number | null
  /** Extra measures from the camera trainer, which sees more of each shot than the optical sensor saves. */
  camera?: CameraShot
}

/** What the camera trainer records around one shot. Millimetres at 5 m like the shot itself; times in ms from the trigger. */
export interface CameraShot {
  /** The most the aim moved away from the shot point in the half second after it. */
  follow: number
  /** How far the aim jumped as the trigger broke, if the path around the shot arrived. */
  jump: number | null
  /** How long the aim had been on the target before the shot, ms (up to the 1.5 s recorded). */
  onTarget: number | null
  /** The path itself: [ms from the trigger, x, y]. Empty if it never arrived. */
  trace: [number, number, number][]
  /** The zero came from the shots themselves, not a calibration: positions say how the shots grouped, not where the
   *  group sits against the sights. */
  selfZeroed?: boolean
}

/** A finished sensor session inside a dry-fire workout. */
export interface SensorSession {
  id: string
  workoutId: string
  startedAt: string
  position: Position
  minutes: number
  shots: SensorShot[]
}

/** One timed stage of the National Team Test: a 4x5 "across" stage (five shots, back behind
 *  the 2 m marker) or a first-shot set-up run (shots until five hits, one position). The two
 *  precision groups are ordinary Bouts in the same workout, not stages. */
export interface NationalTestStage {
  kind: 'across' | 'firstShot'
  position: Position
  /** Seconds. A 4x5 stage: from the previous return (or "Go") to this return, so the four add up
   *  to the component's single clock. A first-shot run: from "Go" to the fifth hit. */
  seconds: number
  /** Targets hit: out of 5 for a 4x5 stage, always 5 for a first-shot run (the clock stops there). */
  hits: number
  /** Which of the five targets fell, scored as on a metal bout. 4x5 stages carry it. */
  targets?: Record<MetalTarget, boolean>
  /** First-shot run only: shots fired to get the five hits, if recorded. Not scored. */
  shots?: number
  /** Clock time (ISO) at the start and end of the stage, so it can be matched to a heart-rate
   *  stream. The end has the stop-tap allowance taken off. */
  startedAt?: string
  endedAt?: string
}

/** A National Team test being shot, or shot: the timed stages in the order
 *  they were done. Its precision groups are the workout's own precision bouts. */
export interface NationalTest {
  id: string
  workoutId: string
  startedAt: string
  stages: NationalTestStage[]
  /** The two precision groups shot as part of this test, set the moment each is
   *  shot. Each id is a pending target until its photo is added, then a bout with
   *  the same id. The workout can hold other precision bouts too; only these count. */
  proneBoutId: string | null
  standingBoutId: string | null
  /** When the athlete finished the test, possibly with parts not shot, for a partial score.
   *  Null or absent while the test is open. */
  finishedAt?: string | null
}

/**
 * A precision bout that has been shot but whose target has not been photographed.
 *
 * The range is open while anyone is shooting, and nobody goes downrange for paper
 * until it is closed and safe, so a precision bout happens first and its target is
 * collected after. This records that it happened. When the target is photographed
 * it becomes an ordinary Bout with the same id and time, and this record is removed.
 */
export interface PendingTarget {
  id: string
  workoutId: string
  /** When the shooting was done, so the bout keeps its place in the session. */
  shotAt: string
  position: Position
}

/** Either kind of bout a workout can hold. */
export type WorkoutEntry = Bout | MetalBout

/** One click adjustment actually dialed into the rifle during a workout's
 *  zero process — a log of what was done, distinct from the correction this
 *  app computes as a suggestion from a bout's group. */
export interface ClickAdjustment {
  id: string
  loggedAt: string
  vertical: number
  verticalDir: 'up' | 'down'
  horizontal: number
  horizontalDir: 'left' | 'right'
  /** Magazines fired afterward to confirm the new zero held, 0-9. */
  clips: number
  note: string
}

/** Feedback a coach left on an athlete's workout — the one thing a coach can
 *  write on data that is otherwise read-only to them. Shared across every
 *  coach linked to the athlete, not just the one who wrote it. */
export interface CoachNote {
  id: string
  coachId: string
  /** Captured at write time, since the athlete reading this has no way to
   *  look a coach's name up themselves. */
  coachName: string
  createdAt: string
  note: string
}

/** The four IBU race formats — each shot in a fixed prone/standing order,
 *  distinguishing a race workout from training beyond just a flag. */
export type RaceType = 'sprint' | 'individual' | 'mass-start' | 'pursuit'

/**
 * A training session: one or more precision bouts and metal bouts, shot
 * under one set of conditions. Wind is entered once here rather than per
 * bout, because it does not change bout to bout inside a session — and any
 * clicks dialed into the rifle along the way are logged here too, since a
 * zero correction is something you do between bouts, not a property of one.
 */
/** A range session shoots (precision and/or metal bouts, wind, zero
 *  clicks); a dryfire session is just time spent and how it went — no
 *  target, no range required. */
export type WorkoutType = 'range' | 'dryfire'

/** One step of a workout template: a bout to shoot, in order, or the zero before them. */
export interface TemplateStep {
  /** A zero is not a bout: it is done when the session's zero is confirmed. */
  kind: 'precision' | 'metal' | 'zero'
  position: Position
  /** Metal bouts with the same number are shot as one combo, with no target heart-rate zone. */
  combo?: number
}

/** A reusable sequence of bouts, saved from a workout the athlete shot. */
export interface WorkoutTemplate {
  id: string
  name: string
  steps: TemplateStep[]
}

/** The template a workout is following, copied onto the workout when it starts so
 *  changing or deleting the saved template later cannot change a session already shot. */
export interface TemplateRun {
  name: string
  steps: TemplateStep[]
}

export interface Workout {
  id: string
  /** ISO timestamp of the first bout, or when the workout was started. */
  startedAt: string
  /** Optional label — falls back to the date wherever it's shown when empty. */
  name: string
  workoutType: WorkoutType
  wind: Wind
  /** Clock position the wind blew from. Only meaningful when wind is not 'none'. */
  windDirection: WindDirection
  clickLog: ClickAdjustment[]
  /** Free notes about the session as a whole — how it felt, what changed,
   *  anything worth remembering that isn't tied to one specific bout. */
  notes: string
  /** Feedback left by a coach who coaches this athlete, oldest first. Empty
   *  for an athlete with no linked coach, or a workout no coach has seen. */
  coachNotes: CoachNote[]
  /** Set when the whole workout was a race rather than training — the format
   *  raced, not just a yes/no, since a sprint and an individual read very
   *  differently. Null for an ordinary training session. Never set for a
   *  dryfire session. */
  raceType: RaceType | null
  /** Minutes spent, for a dryfire session. 0 and unused for a range session. */
  dryfireMinutes: number
  /** Set when the session follows a saved template. Absent or null for a free-form one. */
  template?: TemplateRun | null
  /** When the wind was logged, once per workout; null or absent until it has been. */
  windLoggedAt?: string | null
  /** Weather notes that go with the wind. */
  weatherNotes?: string
  /** When the zero was confirmed, once per workout; null or absent until it has been. */
  zeroConfirmedAt?: string | null
  /** How the session felt, from the check-in on Finish. Null or absent if skipped. */
  checkin?: Checkin | null
  /** A race's course length in kilometres. Null or absent when not recorded, and for other sessions. */
  courseKm?: number | null
}

export interface Ellipse {
  /** Semi-axis lengths in mm, major first. */
  major: number
  minor: number
  /** Major axis angle, degrees counter-clockwise from horizontal, -90..90. */
  angleDeg: number
  /** major / minor. 1 = round, >1 = strung out. */
  aspect: number
}

export interface BoutMetrics {
  /** Mean point of impact, mm from aiming centre. */
  mpi: Point
  /** Distance of the MPI from centre, mm. The zero error. */
  mpiOffset: number
  /** Mean distance of each shot from the MPI, mm. The honest group statistic. */
  meanRadius: number
  /** Largest distance between any two shots, mm. What everyone quotes. */
  extremeSpread: number
  /** Group shape from the shot covariance. */
  ellipse: Ellipse
  /** Shots inside the hit zone as actually fired. */
  hits: number
  /** Shots that would have hit if the rifle were zeroed perfectly.
   *  hitsIfZeroed > hits means the problem is the sight, not the shooter. */
  hitsIfZeroed: number
  /** Distance of shot 1 from the MPI of shots 2..n, mm. Cold-shot check. */
  firstShotDeviation: number
  /** Per-shot drift across the bout, mm per shot, from a least-squares fit. */
  drift: Point
  /** Index (0-based) of a shot that sits far outside the rest, or null. */
  flierIndex: number | null
  /** Sight correction to bring the MPI to centre. */
  correction: SightCorrection
  /** Ring value per shot, in firing order. */
  rings: RingScore[]
  /** Sum of the ring values. */
  ringTotal: number
  /** The most this bout could have scored. */
  ringPossible: number
  /**
   * What the same group would have scored with the sight corrected. The gap to
   * ringTotal is the price of the current zero, in points.
   */
  ringTotalIfZeroed: number
  /** Inner tens, the usual tiebreaker. */
  innerTens: number
  /** Shots close enough to a ring line that the reading could go either way. */
  borderlineShots: number
  /**
   * True for a shot whose hole straddles the true edge of the hit zone
   * (HIT_ZONE_MM) — a "splitter". On a real steel target, contact right at
   * the edge is a coin flip on whether the target actually falls, the same way
   * a hole touching a printed ring line is a coin flip on which ring it
   * counts for. Parallel to shots, in firing order.
   */
  splitters: boolean[]
  /** Count of the above, the usual shorthand for a notice. */
  splitterShots: number
}

export interface SightCorrection {
  vertical: number
  verticalDir: 'up' | 'down'
  horizontal: number
  horizontalDir: 'left' | 'right'
}

/** The order an athlete shoots the five metal targets: alpha (leftmost) first, or
 *  echo (rightmost) first. Kept on the athlete's row so a coach sees it too. */
export type ShootingDirection = 'alpha_to_echo' | 'echo_to_alpha'

export const SHOOTING_DIRECTION_LABEL: Record<ShootingDirection, string> = {
  alpha_to_echo: 'Alpha to Echo',
  echo_to_alpha: 'Echo to Alpha',
}

export type FindingId =
  | 'zero_offset'
  | 'vertical_stringing'
  | 'horizontal_stringing'
  | 'trigger_bias'
  | 'wide_group'
  | 'flier'
  | 'cold_first_shot'
  | 'fatigue_drift'
  | 'standing_gap'
  | 'unstable_npa'
  | 'wind_sensitivity'
  | 'early_signs'
  | 'no_standout'
  // Metal findings: where in a bout, in which position and under what load the misses fall.
  | 'metal_standing_gap'
  | 'metal_standing_volume'
  | 'metal_one_disc'
  | 'metal_scattered'
  | 'metal_late_discs'
  | 'metal_first_disc'
  | 'metal_miss_streaks'
  | 'metal_intensity_drop'
  | 'metal_race_gap'
  | 'solid'

export interface Finding {
  id: FindingId
  title: string
  /** What the data actually says. */
  evidence: string
  /** The most likely cause, in coaching language. */
  cause: string
  severity: 'info' | 'watch' | 'priority'
  /** 0..1. Low when it rests on one bout. */
  confidence: number
  /** How many bouts contributed. */
  sampleSize: number
  position: Position | 'both'
}

export interface Drill {
  id: string
  name: string
  /** One line: what it fixes. */
  purpose: string
  /** Numbered steps. */
  steps: string[]
  minutes: number
  /** Sessions per week. */
  frequency: string
  /** Findings this drill answers. */
  addresses: FindingId[]
  /** Can be done without a range. */
  dryFire: boolean
}

export interface Settings {
  /** Which printed target face you shoot. Sets the scoring rings and the ruler. */
  targetFaceId: string
  /** Bullet diameter, mm. Decides how much of a ring line a hole can break. */
  bulletDiameterMm: number
  /** Sight click value, mm of movement at 50 m per click. Calibrate it. */
  mmPerClick: number
  /**
   * Diameter of the black on the paper you shoot, mm. Follows the chosen face,
   * and is editable for a face printed at a reduced size for short-range work.
   */
  aimingMarkMm: number
  /** Right- or left-handed, so bias diagnoses point the right way. */
  handedness: 'right' | 'left'
  /** Find the shots automatically, on this device. On by default; off means marking them by hand.
   *  The ring itself is found automatically either way. */
  localHoleDetection: boolean
  /** Which detector finds the shots: the trained model (the default) or the older classic one. The model
   *  applies only to target faces it has been trained on; anything else uses the classic detector either way. */
  localDetector: 'model' | 'classic'
}

/** A precision (paper, photo-scored) bout is always this many shots. A metal
 *  bout is DISCS_PER_METAL_BOUT (see metal.ts) — the two disciplines use
 *  different counts, but each is fixed, not a per-bout choice. */
export const PRECISION_SHOTS = 10

export const HIT_ZONE_MM: Record<Position, number> = {
  prone: 45,
  standing: 115,
}

export const RACE_TYPE_LABEL: Record<RaceType, string> = {
  sprint: 'Sprint',
  individual: 'Individual',
  'mass-start': 'Mass start',
  pursuit: 'Pursuit',
}

/** The shooting stages of each format, in order — a sprint is prone then
 *  standing; individual, mass start and pursuit are all four stages, mass
 *  start and pursuit sharing individual's order (prone, prone, standing,
 *  standing) rather than alternating. */
export const RACE_STAGES: Record<RaceType, Position[]> = {
  sprint: ['prone', 'standing'],
  individual: ['prone', 'standing', 'prone', 'standing'],
  'mass-start': ['prone', 'prone', 'standing', 'standing'],
  pursuit: ['prone', 'prone', 'standing', 'standing'],
}

/** How to score a bout that was saved before faces were per-bout. */
export function scoringContext(bout: Pick<Bout, 'targetFaceId' | 'bulletDiameterMm'>, settings: Settings): ScoringContext {
  return {
    faceId: bout.targetFaceId ?? settings.targetFaceId,
    bulletDiameterMm: bout.bulletDiameterMm ?? settings.bulletDiameterMm,
    mmPerClick: settings.mmPerClick,
  }
}

export const settingsContext = (settings: Settings): ScoringContext => ({
  faceId: settings.targetFaceId,
  bulletDiameterMm: settings.bulletDiameterMm,
  mmPerClick: settings.mmPerClick,
})

export const DEFAULT_SETTINGS: Settings = {
  // Anschütz biathlon diopters vary; this is a starting guess, not gospel.
  // Use the calibration helper in Settings to replace it with your rifle's value.
  mmPerClick: 2.5,
  targetFaceId: 'issf-50m',
  // .22 Long Rifle. Air rifle pellets are 4.5 mm.
  bulletDiameterMm: 5.6,
  // Kept in step with the chosen face, and editable for an odd target.
  aimingMarkMm: 112.4,
  handedness: 'right',
  localHoleDetection: true,
  localDetector: 'model',
}
