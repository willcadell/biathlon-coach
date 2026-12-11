import type { PendingTarget, Position, TemplateStep, WorkoutTemplate } from './types'

/** The most steps a template can hold. */
export const MAX_TEMPLATE_STEPS = 40

/** Anything that was shot: a bout, or a precision bout still waiting for its photo. */
export interface ShotLike {
  kind: 'precision' | 'metal'
  position: Position
  shotAt: string
}

/** A pending target is a precision bout that happened, so it counts as a shot. */
export const pendingAsShot = (p: PendingTarget): ShotLike => ({ kind: 'precision', position: p.position, shotAt: p.shotAt })

const byTime = (a: ShotLike, b: ShotLike) => a.shotAt.localeCompare(b.shotAt)

/** The steps a finished workout would make as a template: its bouts, in the
 *  order they were shot. Wind, clicks and notes belong to the day, not the template. */
export function stepsFromEntries(entries: ShotLike[]): TemplateStep[] {
  return [...entries].sort(byTime).slice(0, MAX_TEMPLATE_STEPS).map((e) => ({ kind: e.kind, position: e.position }))
}

/** The bouts that fill a template's steps: those shot so far are matched to the
 *  steps in order, and a bout that is not the next step (an extra, or a different
 *  position) is left out rather than ending the run. */
function matchSteps<T extends ShotLike>(steps: TemplateStep[], entries: T[]): T[] {
  const bouts = steps.filter((s) => s.kind !== 'zero')
  const matched: T[] = []
  for (const e of [...entries].sort(byTime)) {
    const next = bouts[matched.length]
    if (next && next.kind === e.kind && next.position === e.position) matched.push(e)
  }
  return matched
}

/** Which steps are done, and which to do next (`steps.length` when none is left).
 *  An unconfirmed zero is offered first, but passed over once a bout has been shot. */
export function templateProgress(steps: TemplateStep[], entries: ShotLike[], zeroed: boolean): { done: boolean[]; next: number } {
  const shot = stepsDone(steps, entries)
  let bout = 0
  const done = steps.map((s) => (s.kind === 'zero' ? zeroed : bout++ < shot))
  const next = steps.findIndex((s, i) => !done[i] && !(s.kind === 'zero' && shot > 0))
  return { done, next: next === -1 ? steps.length : next }
}

/** The combo already begun for a step's combo number, so its bouts stay together
 *  even if the app is reloaded between them. Null before its first bout. */
export function comboIdFor(steps: TemplateStep[], entries: (ShotLike & { comboId?: string | null })[], index: number): string | null {
  const combo = steps[index]?.combo
  const bouts = steps.filter((s) => s.kind !== 'zero')
  const found = matchSteps(steps, entries).find((e, i) => bouts[i].combo === combo && e.comboId)
  return found?.comboId ?? null
}

/** How many bout steps are done. */
export function stepsDone(steps: TemplateStep[], entries: ShotLike[]): number {
  return matchSteps(steps, entries).length
}

/** The built-in 30/30 precision test: 30 shots prone then 30 standing, ten to a target. */
export const PRECISION_30_30: WorkoutTemplate = {
  id: 'precision-30-30',
  name: '30/30 Precision Test',
  steps: (['prone', 'prone', 'prone', 'standing', 'standing', 'standing'] as const)
    .map((position) => ({ kind: 'precision', position })),
}

/** The name suggested for a session started from a template: "Volume Prone Combos – Dec 10, 2026". */
export const templateSessionName = (template: string, startedAt: string) =>
  `${template} – ${new Date(startedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`

/** Zero, a metal bout in each position, then two combos of four bouts in one position. */
function volumeCombos(position: Position): WorkoutTemplate {
  return {
    id: `volume-${position}-combos`,
    name: `Volume ${position === 'prone' ? 'Prone' : 'Standing'} Combos`,
    steps: [
      { kind: 'zero', position: 'prone' },
      { kind: 'metal', position: 'prone' },
      { kind: 'metal', position: 'standing' },
      ...[1, 2].flatMap((combo) => Array.from({ length: 4 }, (): TemplateStep => ({ kind: 'metal', position, combo }))),
    ],
  }
}

export const VOLUME_PRONE_COMBOS = volumeCombos('prone')
export const VOLUME_STANDING_COMBOS = volumeCombos('standing')

/** "Score: 534 / 600" for a session following the 30/30 test, or the running
 *  total over the targets scored so far. Null for any other template, and until
 *  a target has been photographed. A shot off the target scores nothing, so each
 *  target is out of 100 however many holes were found on it. */
export function testScoreText(
  run: { name: string; steps: TemplateStep[] } | null | undefined,
  entries: (ShotLike & { metrics?: { ringTotal: number } })[],
): string | null {
  if (run?.name !== PRECISION_30_30.name) return null
  const scored = matchSteps(run.steps, entries).flatMap((e) => (e.metrics ? [e.metrics.ringTotal] : []))
  if (scored.length === 0) return null
  const total = scored.reduce((n, x) => n + x, 0)
  const all = scored.length === run.steps.length
  return `${all ? 'Score' : 'Score so far'}: ${total} / ${scored.length * 100}`
}

const POSITION: Record<Position, string> = { prone: 'Prone', standing: 'Standing' }

export function stepLabel(step: TemplateStep): string {
  if (step.kind === 'zero') return 'Zero'
  const bout = `${POSITION[step.position]} ${step.kind}`
  return step.combo ? `${bout}, combo ${step.combo}` : bout
}

/** "Prone precision, standing precision, 2 × prone metal" — a template at a glance. */
export function summariseSteps(steps: TemplateStep[]): string {
  const runs: { label: string; n: number }[] = []
  for (const s of steps) {
    const label = stepLabel(s).toLowerCase()
    const last = runs[runs.length - 1]
    if (last && last.label === label) last.n += 1
    else runs.push({ label, n: 1 })
  }
  const text = runs.map((r) => (r.n > 1 ? `${r.n} × ${r.label}` : r.label)).join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}
