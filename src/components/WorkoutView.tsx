import { useEffect, useMemo, useRef, useState } from 'react'
import type { Bout, BoutTag, Checkin, ClickAdjustment, MetalBout, MetalTarget, NationalTest, PendingTarget, Position, RaceType, SensorSession, Settings, ShootingDirection, TemplateStep, Wind, WindDirection, Workout, WorkoutEntry, WorkoutTemplate } from '../lib/types'
import { RACE_STAGES, RACE_TYPE_LABEL } from '../lib/types'
import { DISCS_PER_METAL_BOUT, METAL_TARGETS, ZONES, ZONE_COLOR, allMissed, comboLabel, hitCount, hitsOf, missCount, timeline } from '../lib/metal'
import { deleteBout, deleteMetalBout, deleteSensorSession, putMetalBout, putSensorSession } from '../lib/db'
import { analyse } from '../lib/diagnostics'
import { errorMessage } from '../lib/errors'
import { uuid } from '../lib/id'
import { CaptureView } from './CaptureView'
import { FeedView } from './FeedView'
import { GoalsProgress } from './GoalsProgress'
import type { GoalData } from '../lib/goalProgress'
import { PersonalCoachRequests } from './PersonalCoachRequests'
import { ShareSheet } from './ShareSheet'
import { useMemberships } from '../lib/feed'
import { Help } from './Help'
import { clickSummary } from '../lib/clicks'
import { clockTime, fromLocalInput, rangeTimeNote, toLocalInput } from '../lib/time'
import { RangeTimeField } from './RangeTimeField'
import { RaceDetails } from './RaceDetails'
import { courseKmFor, formatKm, lapKm, pastStageTime, raceLaps } from '../lib/race'
import { PageTitle } from './LibraryLink'
import { MiniTargets } from './MiniTargets'
import { Confetti, fireSmallConfetti, type ConfettiKind } from './Confetti'
import { TrainingWeekLine } from './TrainingWeek'
import { BoutTagPicker, CheckinCard } from './SessionFeel'
import type { SensorResult } from './SensorTrainer'
import { CameraTrainerCard } from './CameraTrainer'
import { DryfireTimer } from './DryfireTimer'
import { SensorSessionCard } from './SensorSessionCard'
import { NationalTestCard, NationalTestView } from './NationalTestView'
import { SaveTemplateCard, TemplateRunSteps, WorkoutChooser } from './TemplateViews'
import { comboIdFor, pendingAsShot, templateSessionName, testScoreText, type ShotLike } from '../lib/templates'
import { singleCombo } from '../lib/metalSummary'
import { DryfireIcon, GoArrow, PencilIcon, RaceMedalIcon, RangeIcon, ShareIcon, TrashIcon } from './icons'

const WIND_CLOCK_LABEL: Record<WindDirection, string> = {
  '12': '12 · headwind',
  '1': '1', '2': '2',
  '3': '3 · from the right',
  '4': '4', '5': '5',
  '6': '6 · tailwind',
  '7': '7', '8': '8',
  '9': '9 · from the left',
  '10': '10', '11': '11',
}

const fmt = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function WindFields({
  wind, windDirection, onWind, onWindDirection,
}: {
  wind: Wind
  windDirection: WindDirection
  onWind: (w: Wind) => void
  onWindDirection: (d: WindDirection) => void
}) {
  return (
    <>
      <label className="field" style={{ marginBottom: wind === 'none' ? 0 : 12 }}>
        <span>Wind</span>
        <select value={wind} onChange={(e) => onWind(e.target.value as Wind)}>
          <option value="none">None</option>
          <option value="light">Light</option>
          <option value="moderate">Moderate</option>
          <option value="strong">Strong</option>
        </select>
      </label>
      {wind !== 'none' && (
        <label className="field" style={{ marginBottom: 0 }}>
          <span>Wind direction<small>Clock face, facing the target.</small></span>
          <select value={windDirection} onChange={(e) => onWindDirection(e.target.value as WindDirection)}>
            {(Object.keys(WIND_CLOCK_LABEL) as WindDirection[]).map((d) => (
              <option key={d} value={d}>{WIND_CLOCK_LABEL[d]}</option>
            ))}
          </select>
        </label>
      )}
    </>
  )
}

const windText = (wind: Wind, direction: WindDirection) =>
  wind === 'none' ? 'No wind' : `${wind[0].toUpperCase()}${wind.slice(1)} wind from ${direction} o'clock`

/**
 * The weather for the session, noted once and editable. Until it is logged the form is open:
 * wind strength, direction and weather notes. "Log the wind" records it with the time and closes
 * the form, leaving a line of text under the workout's name with an Edit link.
 */
function WindCard({ workout, onChange }: { workout: Workout; onChange: (w: Workout) => void }) {
  const logged = !!workout.windLoggedAt
  // Open until logged; Edit reopens it.
  const [editing, setEditing] = useState(false)
  const open = !logged || editing
  const notes = workout.weatherNotes ?? ''

  if (!open) {
    return (
      <div className="card tight row" style={{ alignItems: 'center', gap: 10 }}>
        <span style={{ flex: 1, fontSize: 14 }}>
          <span className="meta">{clockTime(workout.windLoggedAt as string)} · </span>{windText(workout.wind, workout.windDirection)}
          {notes && <span className="meta"> — {notes}</span>}
        </span>
        <button className="link" style={{ flex: 'none' }} onClick={() => setEditing(true)}>Edit</button>
      </div>
    )
  }

  return (
    <div className="card">
      <WindFields
        wind={workout.wind} windDirection={workout.windDirection}
        onWind={(w) => onChange({ ...workout, wind: w })}
        onWindDirection={(d) => onChange({ ...workout, windDirection: d })}
      />
      <label className="field" style={{ marginTop: 12 }}>
        <span>Weather notes<small>Gusting, swirling, which flag, snow, light, anything worth noting.</small></span>
        <input
          type="text" maxLength={200} placeholder="Optional" value={notes}
          onChange={(e) => onChange({ ...workout, weatherNotes: e.target.value })}
        />
      </label>
      <button
        className="primary" style={{ width: '100%' }}
        onClick={() => { onChange({ ...workout, windLoggedAt: workout.windLoggedAt ?? new Date().toISOString() }); setEditing(false) }}
      >
        {logged ? 'Done' : 'Log the wind'}
      </button>
    </div>
  )
}

/** The format is picked here once and then shown as a logged line with an
 *  Edit link, rather than leaving the whole picker on screen for the rest of
 *  the race. Chosen at the "Race" start button is only a default — nothing
 *  counts as chosen until it's tapped, so a fresh race opens the picker. */
function RaceFormatSummary({
  raceType, courseKm, onEdit,
}: {
  raceType: RaceType
  courseKm?: number | null
  /** Absent while the choices are already showing. */
  onEdit?: () => void
}) {
  return (
    <div style={{ flex: 1, minWidth: 0, minHeight: 44, display: 'flex', flexDirection: 'column', justifyContent: 'center', fontSize: 14 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <span><span className="meta">Format · </span><strong>{RACE_TYPE_LABEL[raceType]}</strong></span>
        {onEdit && <button className="link" style={{ flex: 'none' }} onClick={onEdit}>Edit</button>}
      </div>
      <span className="meta">{raceLaps(raceType)} laps{courseKm ? ` · ${formatKm(courseKm)}` : ''}</span>
    </div>
  )
}

function RaceFormatChoices({ raceType, onPick }: { raceType: RaceType; onPick: (r: RaceType) => void }) {
  return (
    <div className="seg" style={{ flexWrap: 'wrap', marginTop: 12 }} role="group" aria-label="Format">
      {(Object.keys(RACE_TYPE_LABEL) as RaceType[]).map((r) => (
        <button key={r} aria-pressed={raceType === r} onClick={() => onPick(r)} style={{ minWidth: '45%' }}>
          {RACE_TYPE_LABEL[r]}
        </button>
      ))}
    </div>
  )
}

/** The race's shooting stages, in the format's fixed order — replaces the
 *  free-form "+ metal bout" flow for a race workout, since a race's stages
 *  aren't something you add arbitrarily, they're fixed by what you picked. */
function RaceStages({
  raceType, metalBouts, onAddStage, onEditStage,
}: {
  raceType: RaceType
  metalBouts: MetalBout[]
  onAddStage: (position: Position, stageIndex: number) => void
  onEditStage: (bout: MetalBout) => void
}) {
  const sorted = [...metalBouts].sort((a, b) => a.shotAt.localeCompare(b.shotAt))
  const stages = RACE_STAGES[raceType]

  return (
    <>
      <h2>Stages</h2>
      {stages.map((position, i) => {
        const bout = sorted[i]
        const label = `Stage ${i + 1} — ${position === 'prone' ? 'Prone' : 'Standing'}`
        if (!bout) {
          return (
            <button key={i} className="boutrow" onClick={() => onAddStage(position, i)}>
              <div className="grow">
                <div className="title">{label}<GoArrow /></div>
                <div className="meta">Not shot yet</div>
              </div>
            </button>
          )
        }
        const hits = hitsOf(bout)
        return (
          <button key={i} className="boutrow" onClick={() => onEditStage(bout)}>
            <div className="grow">
              <div className="title">{label} · {hitCount(hits)}/{DISCS_PER_METAL_BOUT} hits<GoArrow /></div>
              <div className="meta" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <MiniTargets hits={hits} />
                {bout.heartRate > 0 && `${bout.heartRate} bpm on entry`}
                {rangeTimeNote(bout.rangeSeconds).replace(/^ · /, bout.heartRate > 0 ? ' · ' : '')}
              </div>
            </div>
          </button>
        )
      })}
    </>
  )
}

/** A counter driven purely by two tap targets: no typing numbers. The active
 *  arrow (the direction the running total currently points) is highlighted. */
function Tally({
  label, sub, value, decLabel, decIcon, decActive, incLabel, incIcon, incActive, onDec, onInc,
}: {
  label: string; sub?: string; value: number
  decLabel: string; decIcon: string; decActive?: boolean
  incLabel: string; incIcon: string; incActive?: boolean
  onDec: () => void; onInc: () => void
}) {
  return (
    <div style={{ flex: 'none' }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 5 }}>
        {label}{sub && <small style={{ display: 'block', fontWeight: 400, color: 'var(--text-muted)', marginTop: 3 }}>{sub}</small>}
      </div>
      <div className="seg" style={{ alignItems: 'center', gap: 4 }}>
        <span aria-live="polite" style={{ minWidth: 22, textAlign: 'center', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{value}</span>
        <button type="button" aria-label={decLabel} title={decLabel} aria-pressed={decActive || undefined} onClick={onDec} style={{ width: 40, flex: 'none' }}>{decIcon}</button>
        <button type="button" aria-label={incLabel} title={incLabel} aria-pressed={incActive || undefined} onClick={onInc} style={{ width: 40, flex: 'none' }}>{incIcon}</button>
      </div>
    </div>
  )
}

function ClickLog({ workout, onChange, onConfirmed }: { workout: Workout; onChange: (w: Workout) => void; onConfirmed: () => void }) {
  // Once at least one adjustment exists, the entry form collapses behind a
  // button — filling it back in for every future correction is more
  // clutter than the log itself is worth once it is no longer empty.
  const [open, setOpen] = useState(workout.clickLog.length === 0)
  // Signed running totals: up / right count positive, down / left negative,
  // so tapping the opposite arrow takes a click back off rather than logging
  // both directions at once.
  const [vNet, setVNet] = useState(0)
  const [hNet, setHNet] = useState(0)
  const [clips, setClips] = useState(0)
  const vertical = Math.abs(vNet)
  const verticalDir: 'up' | 'down' = vNet < 0 ? 'down' : 'up'
  const horizontal = Math.abs(hNet)
  const horizontalDir: 'left' | 'right' = hNet > 0 ? 'right' : 'left'
  const [note, setNote] = useState('')

  const entryNow = (): ClickAdjustment => ({
    id: uuid(),
    loggedAt: new Date().toISOString(),
    vertical, verticalDir, horizontal, horizontalDir, clips, note,
  })
  function clear() {
    setVNet(0)
    setHNet(0)
    setClips(0)
    setNote('')
    setOpen(false)
  }
  function add() {
    onChange({ ...workout, clickLog: [...workout.clickLog, entryNow()] })
    clear()
  }
  /** The zero is done. Whatever is half-entered in the form is logged first, so it is not lost. */
  function confirm() {
    const pending = vertical > 0 || horizontal > 0 || clips > 0 || note.trim() !== ''
    onChange({
      ...workout,
      clickLog: pending ? [...workout.clickLog, entryNow()] : workout.clickLog,
      zeroConfirmedAt: new Date().toISOString(),
    })
    clear()
    onConfirmed()
  }

  const remove = (id: string) => onChange({ ...workout, clickLog: workout.clickLog.filter((c) => c.id !== id) })

  return (
    <div className="card">
      {workout.clickLog.length > 0 && (
        <div style={{ marginBottom: open ? 14 : 0 }}>
          {workout.clickLog.map((c) => (
            <div key={c.id} className="row" style={{ alignItems: 'center', marginBottom: 6 }}>
              <span style={{ flex: 1, fontSize: 14 }}>
                {c.vertical > 0 && `${c.vertical} click${c.vertical === 1 ? '' : 's'} ${c.verticalDir}`}
                {c.vertical > 0 && c.horizontal > 0 && ', '}
                {c.horizontal > 0 && `${c.horizontal} click${c.horizontal === 1 ? '' : 's'} ${c.horizontalDir}`}
                {c.vertical === 0 && c.horizontal === 0 && 'No movement'}
                {c.clips > 0 && ` · ${c.clips} clip${c.clips === 1 ? '' : 's'} to confirm`}
                {c.note && <span className="meta"> — {c.note}</span>}
              </span>
              <button className="link danger" aria-label="Remove" style={{ flex: 'none' }} onClick={() => remove(c.id)}><TrashIcon /></button>
            </div>
          ))}
        </div>
      )}

      {!open ? (
        <div className="row">
          <button className="secondary" onClick={() => setOpen(true)}>+ Log another adjustment</button>
          <button className="confirm" onClick={confirm}>Confirmed</button>
        </div>
      ) : (
        <>
          <div className="row" style={{ flexWrap: 'wrap', alignItems: 'flex-end', gap: 10 }}>
            <Tally
              label="Vert" value={vertical}
              decLabel="Down" decIcon="↓" decActive={vNet < 0}
              incLabel="Up" incIcon="↑" incActive={vNet > 0}
              onDec={() => setVNet((n) => Math.max(-99, n - 1))}
              onInc={() => setVNet((n) => Math.min(99, n + 1))}
            />
            <Tally
              label="Horiz" value={horizontal}
              decLabel="Left" decIcon="←" decActive={hNet < 0}
              incLabel="Right" incIcon="→" incActive={hNet > 0}
              onDec={() => setHNet((n) => Math.max(-99, n - 1))}
              onInc={() => setHNet((n) => Math.min(99, n + 1))}
            />
            <Tally
              label="Clips" value={clips}
              decLabel="Fewer clips" decIcon="−"
              incLabel="More clips" incIcon="+"
              onDec={() => setClips((n) => Math.max(0, n - 1))}
              onInc={() => setClips((n) => Math.min(9, n + 1))}
            />

            <label className="field" style={{ flex: '1 1 160px', marginBottom: 0 }}>
              <span>Note</span>
              <input type="text" value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            {workout.clickLog.length > 0 && (
              <button className="secondary" onClick={() => setOpen(false)}>Cancel</button>
            )}
            {/* No disabled condition: 0 and 0 is a real result — "checked
                the zero, nothing needed" is worth logging too. */}
            <button className="primary" onClick={add}>Log this adjustment</button>
            <button className="confirm" onClick={confirm}>Confirmed</button>
          </div>
        </>
      )}
    </div>
  )
}

/**
 * Five targets, left to right, exactly as they sit downrange. Each starts
 * black — a target that hasn't fallen — and a tap turns it white, the same
 * way it looks the moment a hit actually lands. Recording it this way,
 * rather than just a count, is what lets a pattern in WHICH target keeps
 * getting missed show up later.
 */
function TargetDial({ hits, onChange }: { hits: Record<MetalTarget, boolean>; onChange: (hits: Record<MetalTarget, boolean>) => void }) {
  // Sized like the target circles in Analysis: five equal columns, each target a circle filling its
  // column, with the name inside and type scaled from the circle (cqw) so it stays in proportion.
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 6, maxWidth: 680, margin: '0 auto' }}>
      {METAL_TARGETS.map((t) => (
        <button
          key={t}
          type="button"
          aria-pressed={hits[t]}
          aria-label={`${t}, ${hits[t] ? 'hit' : 'not hit'}`}
          onClick={() => onChange({ ...hits, [t]: !hits[t] })}
          style={{
            aspectRatio: '1', borderRadius: '50%', minWidth: 0, padding: 0, cursor: 'pointer',
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2,
            containerType: 'inline-size', boxSizing: 'border-box',
            background: hits[t] ? 'var(--raised)' : 'var(--series-1)',
            border: '3px solid var(--series-1)',
            color: hits[t] ? 'var(--series-1)' : '#fff',
          }}
        >
          <span style={{ fontSize: 'max(10px, 15cqw)', fontWeight: 600, letterSpacing: '0.02em', textTransform: 'capitalize' }}>{t}</span>
          <span aria-hidden="true" style={{ fontSize: 'max(14px, 30cqw)', fontWeight: 700, lineHeight: 1 }}>{hits[t] ? '✓' : ''}</span>
        </button>
      ))}
    </div>
  )
}

function MetalForm({
  workoutId, initial, comboId, comboZone, presetPosition, stageLabel, celebrate, defaultShotAt, onSaved, onCancel,
}: {
  workoutId: string
  /** The colour of the confetti for a clean bout: the session it belongs to. */
  celebrate: ConfettiKind
  /** Present when editing an existing metal bout rather than adding a new one. */
  initial?: MetalBout
  /** The active combo to attach a NEW bout to, if any. Ignored when editing —
   *  an existing bout keeps whatever combo it was already part of. */
  comboId?: string | null
  /** The active combo's target zone, copied onto a NEW bout the same way as
   *  comboId. Ignored when editing, for the same reason. */
  comboZone?: number | null
  /** For a race stage or template step, fixed rather than chosen — the position
   *  toggle is hidden in favour of stageLabel. Ignored when editing. */
  presetPosition?: Position
  stageLabel?: string
  /** For a stage added to a race shot some time ago: its time, taken from the race's date. */
  defaultShotAt?: string
  onSaved: () => void
  onCancel: () => void
}) {
  const [position, setPosition] = useState<Position>(initial?.position ?? presetPosition ?? 'prone')
  const [hits, setHits] = useState<Record<MetalTarget, boolean>>(initial ? hitsOf(initial) : allMissed())
  const [heartRate, setHeartRate] = useState(initial?.heartRate ?? 0)
  const [rangeSeconds, setRangeSeconds] = useState<number | undefined>(initial?.rangeSeconds)
  const [tags, setTags] = useState<BoutTag[]>(initial?.tags ?? [])
  const [timing, setTiming] = useState(false)
  // The two optional measures: shown once added, or when an edited bout already has them.
  const downNow = hitCount(hits)
  const [showHr, setShowHr] = useState((initial?.heartRate ?? 0) > 0)
  const [showRange, setShowRange] = useState((initial?.rangeSeconds ?? 0) > 0)
  // When it was shot: stamped as the form opens, so the time is close to the shooting, not to the
  // moment of saving. Changing it by hand marks the time as entered.
  const [shotAt, setShotAt] = useState(() => initial?.shotAt ?? defaultShotAt ?? new Date().toISOString())
  const [timeEntered, setTimeEntered] = useState(!initial && Boolean(defaultShotAt))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    setSaving(true)
    setError('')
    const bout: MetalBout = {
      kind: 'metal',
      id: initial?.id ?? uuid(),
      workoutId,
      shotAt,
      // Editing a bout keeps how its time was set, unless the time is changed now.
      ...(timeEntered ? { timeSource: 'entered' as const } : initial ? (initial.timeSource ? { timeSource: initial.timeSource } : {}) : { timeSource: 'live' as const }),
      position, hits, heartRate,
      ...(rangeSeconds ? { rangeSeconds } : {}),
      tags,
      comboId: initial ? initial.comboId : (comboId ?? null),
      targetZone: initial ? initial.targetZone : (comboZone ?? null),
    }
    try {
      await putMetalBout(bout)
      // A clean bout is celebrated once it is saved (the form is about to close, so the confetti is
      // mounted outside it). Re-saving a bout that was already 5 for 5 does not repeat it.
      if (downNow === DISCS_PER_METAL_BOUT && !(initial && hitCount(hitsOf(initial)) === DISCS_PER_METAL_BOUT)) fireSmallConfetti(celebrate)
      onSaved()
    } catch (e) {
      setError(errorMessage(e, 'Could not save this bout. Check your connection and try again.'))
      setSaving(false)
    }
  }

  return (
    <>
      <h1 style={{ marginBottom: 14 }}>{stageLabel ?? (initial ? 'Edit metal bout' : comboId ? `${comboLabel(comboZone ?? null)} bout` : 'Metal bout')}</h1>
      <div className="card">
        {!initial && presetPosition ? (
          <p className="meta" style={{ marginTop: 0 }}>{presetPosition === 'prone' ? 'Prone' : 'Standing'}, set by the {celebrate === 'race' ? 'race format' : 'template'}.</p>
        ) : (
          <label className="field">
            <span>Position</span>
            <div className="seg range-blue filled">
              {(['prone', 'standing'] as Position[]).map((p) => (
                <button key={p} aria-pressed={position === p} onClick={() => setPosition(p)}>
                  {p === 'prone' ? 'Prone' : 'Standing'}
                </button>
              ))}
            </div>
          </label>
        )}
        <label className="field">
          <span>Targets<small>{downNow === DISCS_PER_METAL_BOUT
            ? <b className="five-for-five">5 for 5! A clean bout.</b>
            : `${downNow}/${DISCS_PER_METAL_BOUT} down. Tap a target to mark it hit.`}</small></span>
          <TargetDial hits={hits} onChange={setHits} />
        </label>
        <BoutTagPicker value={tags} onChange={setTags} />
        <div className="field">
          <span>Add to this bout<small>Both optional.</small></span>
          <div className="seg range-blue filled add">
            <button
              type="button" aria-pressed={showHr}
              onClick={() => {
                if (showHr && heartRate > 0 && !confirm('Remove the heart rate from this bout?')) return
                if (showHr) setHeartRate(0)
                setShowHr(!showHr)
              }}
            >
              Heart rate
            </button>
            <button
              type="button" aria-pressed={showRange} disabled={timing}
              onClick={() => {
                if (showRange && rangeSeconds && !confirm('Remove the range time from this bout?')) return
                if (showRange) setRangeSeconds(undefined)
                setShowRange(!showRange)
              }}
            >
              Range time
            </button>
          </div>
        </div>
        {showHr && (
          <label className="field">
            <span>Heart rate on entry<small>Coming off the ski or straight from the start.</small></span>
            <input
              type="number" inputMode="numeric" placeholder="—" min={0} max={230}
              value={heartRate || ''}
              onChange={(e) => setHeartRate(Number(e.target.value) || 0)}
            />
          </label>
        )}
        {showRange && <RangeTimeField value={rangeSeconds} onChange={setRangeSeconds} onBusyChange={setTiming} />}
        <label className="field" style={{ marginBottom: 0 }}>
          <span>Time shot<small>{timeEntered ? 'Set by you.' : initial ? 'As recorded.' : 'Stamped when you opened this. Change it if you are entering a bout after the fact.'}</small></span>
          <input
            type="datetime-local" step={60} value={toLocalInput(shotAt)}
            onChange={(e) => {
              const iso = fromLocalInput(e.target.value)
              if (iso) { setShotAt(iso); setTimeEntered(true) }
            }}
          />
        </label>
      </div>
      {error && <div className="notice error">{error}</div>}
      <div className="row">
        <button
          className="secondary danger" style={{ flex: 'none', width: 44, padding: '13px 0' }}
          aria-label={initial ? 'Discard changes' : 'Discard this bout'} title={initial ? 'Discard changes' : 'Discard this bout'}
          onClick={onCancel}
        >
          <TrashIcon />
        </button>
        <button className="confirm" disabled={saving || timing} onClick={() => void save()}>
          {saving ? 'Saving…' : timing ? 'Stop the timer first' : 'Save'}
        </button>
      </div>
    </>
  )
}

/** The best of this session's precision bouts by ring percentage — the one
 *  worth putting on the completion screen and offering to share. Null for a
 *  dry-fire session or a range session with no precision bouts logged. */
function bestBout(bouts: Bout[]): Bout | null {
  if (bouts.length === 0) return null
  return bouts.reduce((best, b) => {
    const pct = b.metrics.ringPossible > 0 ? b.metrics.ringTotal / b.metrics.ringPossible : 0
    const bestPct = best.metrics.ringPossible > 0 ? best.metrics.ringTotal / best.metrics.ringPossible : 0
    return pct > bestPct ? b : best
  })
}

/** Counts up to `target` once, starting `delayMs` after mount — timed to
 *  land just as the checkmark settles. Jumps straight to the final value
 *  for anyone who's asked for less motion. */
function useCountUp(target: number, delayMs: number, durationMs: number): number {
  const [value, setValue] = useState(0)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setValue(target)
      return
    }
    let raf = 0
    const start = performance.now()
    function tick(now: number) {
      const t = Math.max(0, now - start - delayMs)
      const p = Math.min(1, t / durationMs)
      setValue(Math.round(p * target))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, delayMs, durationMs])
  return value
}

/** Replaces the workout form once Finish is tapped — a brief acknowledgment
 *  before dropping back to "Start a session", with a one-tap route into
 *  sharing the session's best target right when it's most relevant. */
function SessionComplete({
  workout, precisionBouts, onDone, saveAsTemplate, metalBouts = [], onCheckin,
}: {
  workout: Workout
  /** Saves how the session felt, from the check-in card. */
  onCheckin?: (checkin: Checkin) => void
  precisionBouts: Bout[]
  onDone: () => void
  /** Present when this session can be kept as a template: its bouts, and how to save. */
  saveAsTemplate?: { entries: ShotLike[]; onSave: (name: string, steps: TemplateStep[]) => Promise<void> }
  /** This session's metal bouts, to offer the metal card as an image. */
  metalBouts?: MetalBout[]
}) {
  const [choosing, setChoosing] = useState(false)
  // Which thing the share sheet is open for: one of this session's targets,
  // or the whole workout.
  const [sheet, setSheet] = useState<{ bout?: Bout; metal?: boolean; combo?: boolean } | null>(null)
  const memberships = useMemberships()
  const best = bestBout(precisionBouts)
  const testScore = testScoreText(workout.template, precisionBouts)
  const shownScore = useCountUp(best?.metrics.ringTotal ?? 0, 450, 600)
  const inOrder = [...precisionBouts].sort((a, b) => a.shotAt.localeCompare(b.shotAt))
  const inClub = memberships !== null && memberships.length > 0
  const onlyCombo = singleCombo(metalBouts)

  // One target has nothing to choose between, so it opens straight away;
  // with several, the button opens a list to pick from instead.
  function onShareClick() {
    if (inOrder.length === 1) setSheet({ bout: inOrder[0] })
    else setChoosing((c) => !c)
  }

  return (
    <div className="session-complete">
      {/* Finishing a race is worth a full burst, in Race red, whatever the result. */}
      {workout.raceType && <Confetti kinds={['race']} />}
      <div className="check-circle">
        <svg viewBox="0 0 24 24"><path d="M5 13l4 4L19 7" /></svg>
      </div>
      <h1>Session logged</h1>
      {testScore && <p className="lede" style={{ marginBottom: 4 }}><strong>{testScore}</strong></p>}
      {best && (
        <p className="lede">
          Best bout: <span className="num">{shownScore}</span>/{best.metrics.ringPossible}
        </p>
      )}
      {choosing && (
        <div style={{ width: '100%', maxWidth: 320, marginBottom: 12, textAlign: 'left' }}>
          <p className="meta" style={{ margin: '0 0 8px' }}>Choose a target to share</p>
          {inOrder.map((b, i) => (
            <button key={b.id} className="boutrow" onClick={() => { setSheet({ bout: b }); setChoosing(false) }}>
              <div className="grow">
                <div className="title">
                  {b.metrics.ringTotal}/{b.metrics.ringPossible} <span className="pill">{b.position}</span>
                  {b.id === best?.id && <span className="pill">best</span>}
                </div>
                <div className="meta">Bout {i + 1} · {fmt(b.shotAt)}</div>
              </div>
              <ShareIcon />
            </button>
          ))}
        </div>
      )}
      {onCheckin && (
        <div style={{ width: '100%', maxWidth: 420, textAlign: 'left' }}>
          <CheckinCard value={workout.checkin} onChange={onCheckin} />
        </div>
      )}
      {saveAsTemplate && <SaveTemplateCard entries={saveAsTemplate.entries} defaultName={workout.name} onSave={saveAsTemplate.onSave} />}
      <div className="row">
        <button className="secondary" onClick={onDone}>Back to start</button>
        {inOrder.length > 0 && (
          <button className="primary" onClick={onShareClick}>
            {inOrder.length === 1 ? 'Share this target' : choosing ? 'Cancel' : 'Share a target…'}
          </button>
        )}
        {/* A dry-fire or race session has no target to share, so posting the
            session is the share action — a proper button, not a footnote. */}
        {inOrder.length === 0 && inClub && (
          <button className="primary" onClick={() => setSheet({})}>
            {workout.raceType ? 'Share this race' : 'Share this session'}
          </button>
        )}
      </div>
      {metalBouts.length > 0 && (
        // One image per combo: a session that is just one combo offers the combo's card, not a second, session-wide one.
        <button className="secondary" style={{ marginTop: 14, maxWidth: 320 }} onClick={() => setSheet(onlyCombo ? { combo: true } : { metal: true })}>
          <ShareIcon /> {onlyCombo ? 'Share combo as image' : workout.raceType ? 'Share race result as image' : 'Share metal session as image'}
        </button>
      )}
      {inClub && inOrder.length > 0 && (
        <button className="link" style={{ marginTop: 14 }} onClick={() => setSheet({})}>
          Post this workout to the club feed
        </button>
      )}
      {sheet && <ShareSheet bout={sheet.bout} workout={workout} metalBouts={sheet.metal ? metalBouts : undefined} combo={sheet.combo ? onlyCombo ?? undefined : undefined} onClose={() => setSheet(null)} onPostedDone={onDone} />}
    </div>
  )
}

/** Asks how a precision bout is being recorded. The range is open while anyone shoots, so the
 *  usual answer is "shot, photograph the target later"; photographing now is for when the target
 *  can already be collected. */
function PrecisionChoiceDialog({
  position: fixed, onLater, onNow, onCancel,
}: {
  position?: Position
  onLater: (position: Position) => void | Promise<void>
  onNow: (position: Position) => void
  onCancel: () => void
}) {
  const [position, setPosition] = useState<Position>(fixed ?? 'prone')
  return (
    <div className="modal-overlay" role="dialog" aria-modal="true">
      <div className="modal-card">
        <h2 style={{ marginTop: 0 }}>Precision</h2>
        {fixed ? (
          <p className="meta">{fixed === 'prone' ? 'Prone' : 'Standing'}, ten shots.</p>
        ) : (
          <div className="seg range-blue filled" style={{ marginBottom: 10 }}>
            {(['prone', 'standing'] as Position[]).map((p) => (
              <button key={p} aria-pressed={position === p} onClick={() => setPosition(p)}>{p === 'prone' ? 'Prone' : 'Standing'}</button>
            ))}
          </div>
        )}
        <p className="meta">
          The range is open while you shoot, so the target stays put. Record the bout now and photograph the
          target after, once the range is closed.
        </p>
        <button className="primary" style={{ width: '100%' }} onClick={() => void onLater(position)}>Add target later</button>
        <div className="row" style={{ marginTop: 8 }}>
          <button className="secondary danger" style={{ flex: 'none', width: 44, padding: '13px 0' }} aria-label="Cancel" title="Cancel" onClick={onCancel}><TrashIcon /></button>
          <button className="primary" onClick={() => onNow(position)}>Add target now</button>
        </div>
      </div>
    </div>
  )
}

/** A bout that has been shot and is waiting on its target photo. */
function PendingRow({ target, onPhotograph, onRemove }: { target: PendingTarget; onPhotograph: () => void; onRemove?: () => void }) {
  return (
    <div className="boutrow" style={{ cursor: 'default', flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
      <div>
        <div className="title">{target.position === 'prone' ? 'Prone' : 'Standing'} precision</div>
        <div className="meta">Shot {fmt(target.shotAt)}</div>
      </div>
      <div className="row">
        {onRemove && (
          <button className="secondary danger" style={{ flex: 'none', width: 44, padding: '13px 0' }} aria-label="Remove this bout" title="Remove" onClick={onRemove}><TrashIcon /></button>
        )}
        <button className="primary" onClick={onPhotograph}>Add target photo</button>
      </div>
    </div>
  )
}

function PrecisionRow({ bout, workout, onDeleted }: { bout: Bout; workout: Workout; onDeleted: () => void }) {
  const [sharing, setSharing] = useState(false)

  return (
    <div className="boutrow" style={{ cursor: 'default' }}>
      <div className="grow">
        <div className="title">
          {bout.metrics.ringTotal}/{bout.metrics.ringPossible} <span className="pill">{bout.position}</span>
        </div>
        <div className="meta">
          {bout.shots.length} shot{bout.shots.length === 1 ? '' : 's'} · {bout.metrics.meanRadius.toFixed(0)} mm mean radius
        </div>
        {sharing && <ShareSheet bout={bout} workout={workout} onClose={() => setSharing(false)} />}
      </div>
      <div style={{ display: 'flex', gap: 12, flex: 'none', alignItems: 'center' }}>
        <button className="link" aria-label="Share this target" onClick={() => setSharing(true)}>
          <ShareIcon />
        </button>
        <button
          className="link danger"
          aria-label="Remove"
          onClick={async () => {
            if (!confirm('Delete this precision bout and its photo? This cannot be undone.')) return
            await deleteBout(bout.id)
            onDeleted()
          }}
        >
          <TrashIcon />
        </button>
      </div>
    </div>
  )
}

function MetalRow({ bout, onEdit, onDeleted }: { bout: MetalBout; onEdit: () => void; onDeleted: () => void }) {
  const hits = hitsOf(bout)
  return (
    <div className="boutrow" style={{ cursor: 'default' }}>
      <div className="grow">
        <div className="title">
          {hitCount(hits)}/{DISCS_PER_METAL_BOUT} hits <span className="pill">{bout.position}</span>
        </div>
        <div className="meta" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <MiniTargets hits={hits} />
          metal · {clockTime(bout.shotAt)}{bout.timeSource === 'entered' && ' (set by hand)'}{bout.heartRate > 0 && ` · ${bout.heartRate} bpm on entry`}{rangeTimeNote(bout.rangeSeconds)}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 12, flex: 'none' }}>
        <button className="link" onClick={onEdit}>Edit</button>
        <button
          className="link danger"
          aria-label="Remove"
          onClick={async () => {
            if (!confirm('Delete this metal bout?')) return
            await deleteMetalBout(bout.id)
            onDeleted()
          }}
        >
          <TrashIcon />
        </button>
      </div>
    </div>
  )
}

/** Asked once, when a combo starts — a target heart-rate zone applies to
 *  every round in it, not chosen per round. Optional: the athlete's own
 *  zones aren't something this app knows, so skipping it is a first-class
 *  option, not a lesser one. */
function StartComboDialog({ onStart, onCancel }: { onStart: (zone: number | null) => void; onCancel: () => void }) {
  const [zone, setZone] = useState<number | null>(null)
  return (
    <div className="modal-overlay" role="dialog" aria-modal="true">
      <div className="modal-card">
        {/* Written out rather than behind a "?": a floating note opened here sits over the zone buttons. */}
        <h2 style={{ marginTop: 0 }}>Start a combo</h2>
        <p className="meta" style={{ marginTop: 0 }}>Every metal bout you add from here joins this combo, until you end it.</p>
        <span style={{ display: 'block', marginBottom: 6 }}>Target Heart Rate Zone</span>
        <p className="meta" style={{ margin: '0 0 8px' }}>Optional — a number for your own reference, so pick whatever your own zones mean to you.</p>
        <div className="seg">
          {ZONES.map((z) => {
            const active = zone === z
            const color = ZONE_COLOR[z]
            return (
              <button
                key={z}
                aria-pressed={active}
                aria-label={active ? `Zone ${z}, tap to remove` : `Zone ${z}`}
                onClick={() => setZone(active ? null : z)}
                style={active
                  ? { background: color, borderColor: color, color: '#fff', fontWeight: 600 }
                  : { borderColor: color, color }}
              >
                {z}
              </button>
            )
          })}
        </div>
        <div className="row" style={{ marginTop: 14 }}>
          <button className="secondary" onClick={onCancel}>Cancel</button>
          <button className="primary" onClick={() => onStart(zone)}>Start</button>
        </div>
      </div>
    </div>
  )
}

function ComboRow({
  targetZone, rounds, onEditRound, onDeleted, onEnd,
}: {
  targetZone: number | null
  rounds: MetalBout[]
  onEditRound: (bout: MetalBout) => void
  onDeleted: () => void
  /** Present on the combo that is running: the way to end it, at the top right of its box. */
  onEnd?: () => void
}) {
  const shots = rounds.length * DISCS_PER_METAL_BOUT
  const misses = rounds.reduce((n, b) => n + missCount(hitsOf(b)), 0)
  return (
    <div className="card">
      <div className="row" style={{ alignItems: 'baseline', marginBottom: 8 }}>
        <div className="title" style={{ flex: 1 }}>
          {comboLabel(targetZone)}{onEnd ? ' in progress' : ''} · {rounds.length} bout{rounds.length === 1 ? '' : 's'}
          {rounds.length > 0 && ` · ${shots - misses}/${shots} hits`}
        </div>
        {onEnd && <button className="link" style={{ flex: 'none' }} onClick={onEnd}>End combo</button>}
      </div>
      {onEnd && rounds.length === 0 && (
        <p className="meta" style={{ margin: '0 0 4px' }}>Every metal bout you add now joins this combo, until you end it.</p>
      )}
      {rounds.map((r, i) => (
        <div key={r.id} className="row" style={{ alignItems: 'center', marginBottom: 4 }}>
          <span className="meta" style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 6 }}>
            <MiniTargets hits={hitsOf(r)} />
            Bout {i + 1} · {r.position} · {hitCount(hitsOf(r))}/{DISCS_PER_METAL_BOUT} · {clockTime(r.shotAt)}
            {r.heartRate > 0 && ` · ${r.heartRate} bpm`}{rangeTimeNote(r.rangeSeconds)}
          </span>
          <div style={{ display: 'flex', gap: 12, flex: 'none' }}>
            <button className="link" aria-label="Edit this bout" title="Edit this bout" onClick={() => onEditRound(r)}>
              <PencilIcon />
            </button>
            <button
              className="link danger"
              aria-label="Remove"
              onClick={async () => {
                if (!confirm('Delete this bout?')) return
                await deleteMetalBout(r.id)
                onDeleted()
              }}
            >
              <TrashIcon />
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * The precision-bout suggestions collected across one workout, in one place,
 * rather than repeated after every single bout — a few bouts in, a pattern
 * across the session is worth more than any one group's read.
 */
function WorkoutAnalysis({ bouts, workout, settings }: { bouts: Bout[]; workout: Workout; settings: Settings }) {
  const findings = useMemo(() => analyse(bouts, settings, [workout]), [bouts, settings, workout])
  if (bouts.length === 0) return null

  return (
    <>
      <h2>
        Workout analysis
        <Help>It's a running read, not a verdict — it sharpens as you log more.</Help>
      </h2>
      <p className="meta" style={{ marginTop: -6 }}>
        From the {bouts.length} precision bout{bouts.length === 1 ? '' : 's'} logged this session.
      </p>
      {findings.length === 0 ? (
        <p className="meta">Nothing stands out yet.</p>
      ) : (
        findings.map((f, i) => (
          <div key={`${f.id}-${i}`} className={`finding ${f.severity}`}>
            <h3>{f.title}</h3>
            <p style={{ marginBottom: 0 }}>{f.cause}</p>
          </div>
        ))
      )}
    </>
  )
}

type Mode = 'entries' | 'addPrecision' | 'addMetal' | 'nationalTest'

type StartKind = 'range' | 'dryfire' | 'race'

interface Props {
  settings: Settings
  workout: Workout | null
  /** This workout's own entries, oldest first. */
  entries: WorkoutEntry[]
  onStart: (kind: StartKind) => Promise<void>
  onFinish: () => void
  /** Deletes the workout entirely (and anything already logged in it) and
   *  returns to "Start a session" — distinct from Finish, which just stops
   *  adding to a workout that's kept as-is. */
  onCancel: () => void
  onWorkoutChanged: (workout: Workout) => void
  onDataChanged: () => void
  /** The athlete's whole logged history, for the goal progress on the start screen. */
  history?: GoalData
  /** The order the athlete fires the metal targets, for the training-week suggestions. */
  shootingDirection?: ShootingDirection
  /** Opens "Your week" in Analysis, from the line under the title. */
  onOpenWeek?: () => void
  /** Every saved sensor session; this workout's are shown under the camera trainer. */
  sensorSessions?: SensorSession[]
  /** Every saved National Team test; a range workout may hold one, shot with the guided view. */
  nationalTests?: NationalTest[]
  onNationalTestChanged?: (test: NationalTest) => void
  onStartNationalTest?: (workoutId: string) => Promise<void>
  /** Removes the test and the two precision groups shot for it. */
  onDeleteNationalTest?: (test: NationalTest) => Promise<void>
  /** The athlete's saved templates, to start a session from. */
  /** Precision bouts that were shot but whose target has not been photographed. */
  pendingTargets?: PendingTarget[]
  onMarkPending?: (workoutId: string, position: Position) => Promise<PendingTarget>
  onDeletePending?: (id: string) => Promise<void>
  templates?: WorkoutTemplate[]
  onSaveTemplate?: (name: string, steps: TemplateStep[]) => Promise<void>
  onDeleteTemplate?: (id: string) => Promise<void>
}

/**
 * The Shoot tab: one workout at a time. A range session is built up out of
 * any number of precision bouts and metal bouts, with wind and the clicks
 * actually dialed in logged once at the workout level; a dryfire session is
 * just time spent and how it went, no range required.
 */
/** A session page's heading, led by the icon its kind has on the start buttons and in the feed. */
function SessionTitle({ Icon, colour, children }: { Icon: typeof RangeIcon; colour: string; children: React.ReactNode }) {
  return (
    <h1 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <span style={{ color: colour, display: 'inline-flex', flex: 'none' }}><Icon size={24} /></span>
      <span style={{ minWidth: 0 }}>{children}</span>
    </h1>
  )
}

/** A race session is Race red wherever other sessions are blue: every screen in it,
 *  through to "Session logged". */
export function WorkoutView(props: Props) {
  return (
    <div className={props.workout?.raceType ? 'session-theme race-session' : 'session-theme'}>
      <WorkoutScreens {...props} />
    </div>
  )
}

function WorkoutScreens({ settings, shootingDirection, onOpenWeek, workout, entries, onStart, onFinish, onCancel, onWorkoutChanged, onDataChanged, history, sensorSessions = [], nationalTests = [], onNationalTestChanged, onStartNationalTest, onDeleteNationalTest, templates = [], onSaveTemplate, onDeleteTemplate, pendingTargets = [], onMarkPending, onDeletePending }: Props) {
  const [trainerOpen, setTrainerOpen] = useState(false)      // the dry-fire timer makes way for the targets
  const [testError, setTestError] = useState('')
  // The workout for which "Start a new workout" was chosen, so the choice is per session.
  const [choseNewFor, setChoseNewFor] = useState<string | null>(null)
  // What a precision bout is about to be photographed as: its position fixed by a template or
  // a choice already made, or a target that was shot earlier and is only now being collected.
  const [capture, setCapture] = useState<{ position?: Position; pending?: PendingTarget } | null>(null)
  // Asking how a precision bout was shot, and from which position if that is already known.
  const [precisionDialog, setPrecisionDialog] = useState<{ position?: Position } | null>(null)
  const [pendingError, setPendingError] = useState('')
  const [mode, setMode] = useState<Mode>('entries')
  const [editingMetal, setEditingMetal] = useState<MetalBout | null>(null)
  const [activeComboId, setActiveComboId] = useState<string | null>(null)
  const [activeComboZone, setActiveComboZone] = useState<number | null>(null)
  const [startingCombo, setStartingCombo] = useState(false)
  const [editingZero, setEditingZero] = useState(false)
  // A race stage or template step being shot. A template also names it, and says which combo it joins.
  const [pendingStage, setPendingStage] = useState<{ index: number; position: Position; label?: string; comboId?: string } | null>(null)
  const [starting, setStarting] = useState<StartKind | null>(null)
  const [startError, setStartError] = useState('')
  const [complete, setComplete] = useState(false)
  // On the start screen, whether the Range / Dryfire / Race buttons have
  // scrolled out of sight — the feed below can run long, so a way back up.
  const startButtons = useRef<HTMLDivElement>(null)
  const [startOffscreen, setStartOffscreen] = useState(false)
  useEffect(() => {
    const el = startButtons.current
    if (workout || !el || typeof IntersectionObserver === 'undefined') { setStartOffscreen(false); return }
    const io = new IntersectionObserver(([entry]) => setStartOffscreen(!entry.isIntersecting))
    io.observe(el)
    return () => io.disconnect()
  }, [workout])
  // Which workout's race format has been confirmed (or is being re-edited).
  const [formatConfirmedId, setFormatConfirmedId] = useState<string | null>(null)
  const [editingFormat, setEditingFormat] = useState(false)

  const precisionBouts = entries.filter((e): e is Bout => e.kind === 'precision')
  const metalBouts = entries.filter((e): e is MetalBout => e.kind === 'metal')
  const nationalTest = workout ? nationalTests.find((t) => t.workoutId === workout.id) : undefined
  // Shot, but with no photo yet. Once the photo is in, the bout has the same id and this is hidden.
  const workoutPending = workout
    ? pendingTargets.filter((p) => p.workoutId === workout.id && !precisionBouts.some((b) => b.id === p.id))
    : []
  // The National Team test collects its own two targets at the end, so they are not listed loose.
  const testIds = new Set([nationalTest?.proneBoutId, nationalTest?.standingBoutId])
  const loosePending = workoutPending.filter((p) => !testIds.has(p.id))
  // Everything that was shot, for matching against a template's steps.
  const shotSoFar = [...entries, ...workoutPending.map(pendingAsShot)]

  async function handleStart(kind: StartKind) {
    setStarting(kind)
    setStartError('')
    try {
      await onStart(kind)
    } catch (e) {
      setStartError(errorMessage(e, 'Could not start the session. Check your connection and try again.'))
    } finally {
      setStarting(null)
    }
  }

  function handleCancel() {
    if (!confirm('Cancel this session? Everything logged in it — bouts, photos, notes — will be deleted. This cannot be undone.')) return
    onCancel()
  }

  // Reset here rather than on Finish, so the next session started doesn't
  // land straight back on this one's completion screen.
  function handleDone() {
    setComplete(false)
    onFinish()
  }

  if (!workout) {
    return (
      <>
        <PersonalCoachRequests />
        <PageTitle marginBottom={14}>Start a session</PageTitle>
        {history && onOpenWeek && <TrainingWeekLine data={history} settings={settings} direction={shootingDirection} onOpen={onOpenWeek} />}
        {startError && <div className="notice error">{startError}</div>}
        <div className="row" ref={startButtons}>
          {/* Each kind of session in its own colour, matching its tile in the
              feed. The violet and orange are deepened so white text on them is
              still comfortably readable. */}
          <button className="primary" onClick={() => void handleStart('range')} disabled={starting !== null}>
            <RangeIcon size={20} />
            {starting === 'range' ? 'Starting…' : 'Range'}
          </button>
          <button
            className="primary" style={{ background: 'color-mix(in srgb, var(--dryfire) 72%, black)' }}
            onClick={() => void handleStart('dryfire')} disabled={starting !== null}
          >
            <DryfireIcon size={20} />
            {starting === 'dryfire' ? 'Starting…' : 'Dryfire'}
          </button>
          <button
            className="primary" style={{ background: 'color-mix(in srgb, var(--series-2) 80%, black)' }}
            onClick={() => void handleStart('race')} disabled={starting !== null}
          >
            <RaceMedalIcon size={20} />
            {starting === 'race' ? 'Starting…' : 'Race'}
          </button>
        </div>
        {history && <GoalsProgress data={history} />}
        <FeedView role="athlete" />
        <button
          type="button"
          className={`to-top${startOffscreen ? ' show' : ''}`}
          aria-label="Back to the top to start a session" title="Start a session"
          aria-hidden={!startOffscreen} tabIndex={startOffscreen ? 0 : -1}
          onClick={() => {
            // .main is the scrolling element now, not the document — see styles.css.
            document.querySelector('.main')?.scrollTo({
              top: 0,
              behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
            })
          }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="22" height="22" aria-hidden="true">
            <path d="M12 19V5M5.5 11.5L12 5l6.5 6.5" />
          </svg>
        </button>
      </>
    )
  }

  if (complete) {
    return (
      <SessionComplete
        workout={workout} precisionBouts={precisionBouts} metalBouts={metalBouts} onDone={handleDone}
        onCheckin={(checkin) => onWorkoutChanged({ ...workout, checkin })}
        // Only a free-form range session offers to become a template: a race has its own
        // fixed stages, and one that followed a template or the test already is one.
        saveAsTemplate={!workout.raceType && workout.workoutType === 'range' && !workout.template && !nationalTest && shotSoFar.length > 0 && onSaveTemplate
          ? { entries: shotSoFar, onSave: onSaveTemplate }
          : undefined}
      />
    )
  }

  if (workout.workoutType === 'dryfire') {
    // The camera trainer's sessions; earlier ones from the optical sensor are kept and shown the same way.
    // The optical sensor trainer (SensorTrainer.tsx) is no longer offered on screen.
    const keepSensorSession = (r: SensorResult) => {
      onWorkoutChanged({
        ...workout,
        dryfireMinutes: (workout.dryfireMinutes || 0) + r.minutes,
        notes: workout.notes ? `${workout.notes}\n${r.line}` : r.line,
      })
      // Keep the session itself, with its shots and routes, so History and Analysis can read it later.
      void putSensorSession({ id: uuid(), workoutId: workout.id, ...r.session })
        .then(onDataChanged)
        .catch((e) => console.error('Could not save the sensor session', e))
    }
    return (
      <>
        <SessionTitle Icon={DryfireIcon} colour="var(--dryfire)">{workout.name || 'Dry-fire session'}</SessionTitle>
        <p className="lede">Started {fmt(workout.startedAt)}.</p>

        <DryfireTimer
          workoutId={workout.id}
          compact={trainerOpen}
          onMinutesChange={(d) => onWorkoutChanged({ ...workout, dryfireMinutes: Math.max(0, (workout.dryfireMinutes || 0) + d) })}
        />

        <label className="field">
          <span>Name<small>Optional — shown instead of the date in History.</small></span>
          <input
            type="text" placeholder={fmt(workout.startedAt)}
            value={workout.name ?? ''}
            onChange={(e) => onWorkoutChanged({ ...workout, name: e.target.value })}
          />
        </label>

        <label className="field">
          <span>Minutes</span>
          <input
            type="number" inputMode="numeric" min={0}
            value={workout.dryfireMinutes || ''}
            onChange={(e) => onWorkoutChanged({ ...workout, dryfireMinutes: Number(e.target.value) || 0 })}
          />
        </label>

        <CameraTrainerCard position="prone" history={sensorSessions} onFinish={keepSensorSession} onOpenChange={setTrainerOpen} />
        {sensorSessions.filter((s) => s.workoutId === workout.id).map((s) => (
          <SensorSessionCard
            key={s.id} session={s}
            onDelete={() => { if (confirm('Remove this sensor session? Its minutes and note stay in the workout.')) void deleteSensorSession(s.id).then(onDataChanged) }}
          />
        ))}

        <h2>Notes</h2>
        <textarea
          value={workout.notes ?? ''}
          placeholder="How it went, what to try next time…"
          onChange={(e) => onWorkoutChanged({ ...workout, notes: e.target.value })}
        />

        <div className="row" style={{ marginTop: 10 }}>
          <button
          className="secondary danger" style={{ flex: 'none', width: 44, padding: '13px 0' }}
          aria-label="Cancel session" title="Cancel session" onClick={handleCancel}
        >
          <TrashIcon />
        </button>
          <button className="confirm" onClick={() => setComplete(true)}>Complete session</button>
        </div>
      </>
    )
  }

  async function startNationalTest() {
    if (!onStartNationalTest) return
    setTestError('')
    try {
      await onStartNationalTest(workout!.id)
      if (!workout!.name) onWorkoutChanged({ ...workout!, name: templateSessionName('National Team Test', workout!.startedAt) })
      setMode('nationalTest')
    } catch (e) {
      setTestError(errorMessage(e, 'Could not start the test. Check your connection and try again.'))
    }
  }

  if (mode === 'nationalTest' && nationalTest && onNationalTestChanged) {
    return (
      <NationalTestView
        settings={settings} workout={workout} test={nationalTest} bouts={precisionBouts}
        pendingTargets={workoutPending}
        onMarkPending={(position) => (onMarkPending ? onMarkPending(workout.id, position) : Promise.reject(new Error('Pending targets are not available here.')))}
        onTestChanged={onNationalTestChanged} onDataChanged={onDataChanged}
        onBack={() => setMode('entries')}
        onCancel={() => {
          void (onDeleteNationalTest?.(nationalTest) ?? Promise.resolve())
            .then(() => {
              // The suggested name goes with the test; one the athlete typed stays.
              if (workout.name === templateSessionName('National Team Test', workout.startedAt)) onWorkoutChanged({ ...workout, name: '' })
              setMode('entries')
              onDataChanged()
            })
            .catch((e) => setTestError(errorMessage(e, 'Could not remove the test.')))
        }}
      />
    )
  }

  if (mode === 'addPrecision') {
    return (
      <CaptureView
        settings={settings}
        workout={workout}
        onSaved={onDataChanged}
        fixedPosition={capture?.position}
        pending={capture?.pending}
        onExit={() => { setCapture(null); setMode('entries') }}
      />
    )
  }

  if (mode === 'addMetal') {
    return (
      <MetalForm
        workoutId={workout.id}
        celebrate={workout.raceType ? 'race' : 'range'}
        initial={editingMetal ?? undefined}
        comboId={pendingStage?.comboId ?? activeComboId}
        comboZone={pendingStage?.comboId ? null : activeComboZone}
        presetPosition={pendingStage?.position}
        defaultShotAt={workout.raceType && pendingStage ? pastStageTime(workout.startedAt, pendingStage.index) : undefined}
        stageLabel={pendingStage ? pendingStage.label ?? `Stage ${pendingStage.index + 1} — ${pendingStage.position === 'prone' ? 'Prone' : 'Standing'}` : undefined}
        onSaved={() => { onDataChanged(); setEditingMetal(null); setPendingStage(null); setMode('entries') }}
        onCancel={() => { setEditingMetal(null); setPendingStage(null); setMode('entries') }}
      />
    )
  }

  // An empty range session first asks how it should run; anything already chosen or shot skips it.
  // Once the zero is confirmed it shrinks to a line under the weather; Edit brings the log back.
  const zeroShown = !!workout.zeroConfirmedAt && !editingZero
  const formatOpen = editingFormat || (formatConfirmedId !== workout.id && metalBouts.length === 0)
  const endCombo = () => { setActiveComboId(null); setActiveComboZone(null) }
  const showChooser = !workout.raceType && entries.length === 0 && workoutPending.length === 0 && !nationalTest && !workout.template && choseNewFor !== workout.id

  function finishSession() {
    const n = workoutPending.length
    if (n > 0 && !confirm(`${n} shot target${n === 1 ? ' has' : 's have'} no photo yet, and can't be photographed once the ${workout?.raceType ? 'race' : 'session'} is complete. Complete anyway?`)) return
    setComplete(true)
  }

  return (
    <>
      {/* --series-1 is blue here, and race red inside a race session. */}
      <SessionTitle Icon={workout.raceType ? RaceMedalIcon : RangeIcon} colour="var(--series-1)">
        {workout.name || (workout.raceType ? 'Race' : 'Range workout')} {workout.raceType && <span className="pill">{RACE_TYPE_LABEL[workout.raceType]}</span>}
      </SessionTitle>
      <p className="lede">Started {fmt(workout.startedAt)}.</p>

      <label className="field">
        <span>Name<small>Optional — shown instead of the date in History.</small></span>
        <input
          type="text" placeholder={fmt(workout.startedAt)}
          value={workout.name ?? ''}
          onChange={(e) => onWorkoutChanged({ ...workout, name: e.target.value })}
        />
      </label>

      <WindCard workout={workout} onChange={onWorkoutChanged} />

      {zeroShown && (
        <div className="card tight row" style={{ alignItems: 'center', gap: 10 }}>
          <span style={{ flex: 1, fontSize: 14 }}>
            <span className="meta">{clockTime(workout.zeroConfirmedAt as string)} · </span>
            Zero confirmed{workout.clickLog.length > 0 ? <> · {clickSummary(workout.clickLog)}</> : <span className="meta"> — no adjustments</span>}
          </span>
          <button className="link" style={{ flex: 'none' }} onClick={() => setEditingZero(true)}>Edit</button>
        </div>
      )}

      {workout.raceType && (
        <div className="card">
          <RaceDetails workout={workout} stages={metalBouts} parentSaves onSaved={(next) => { onWorkoutChanged(next); onDataChanged() }}>
            <RaceFormatSummary
              raceType={workout.raceType} courseKm={workout.courseKm}
              onEdit={formatOpen ? undefined : () => setEditingFormat(true)}
            />
          </RaceDetails>
          {formatOpen && (
            <RaceFormatChoices
              raceType={workout.raceType}
              onPick={(r) => {
                // The lap stays the same length; the course follows the format's laps.
                onWorkoutChanged({ ...workout, raceType: r, courseKm: courseKmFor(lapKm(workout.courseKm, workout.raceType!), r) })
                setFormatConfirmedId(workout.id)
                setEditingFormat(false)
              }}
            />
          )}
        </div>
      )}

      {!zeroShown && (
        <>
          <h2 id="zero-log">Zero clicks logged</h2>
          <ClickLog workout={workout} onChange={onWorkoutChanged} onConfirmed={() => setEditingZero(false)} />
        </>
      )}

      <WorkoutAnalysis bouts={precisionBouts} workout={workout} settings={settings} />

      {workout.raceType ? (
        <RaceStages
          raceType={workout.raceType}
          metalBouts={metalBouts}
          onAddStage={(position, index) => { setPendingStage({ index, position }); setMode('addMetal') }}
          onEditStage={(bout) => { setEditingMetal(bout); setMode('addMetal') }}
        />
      ) : (
        <>
          <h2>This workout</h2>
          {showChooser && (
            <WorkoutChooser
              templates={templates} error={testError}
              onNew={() => setChoseNewFor(workout.id)}
              onNationalTest={onStartNationalTest ? () => void startNationalTest() : undefined}
              onTemplate={(t) => onWorkoutChanged({
                ...workout, name: workout.name || templateSessionName(t.name, workout.startedAt), template: { name: t.name, steps: t.steps },
              })}
              onDelete={onDeleteTemplate ? (t) => void onDeleteTemplate(t.id) : undefined}
            />
          )}
          {!showChooser && workout.template && (
            <TemplateRunSteps
              run={workout.template} entries={shotSoFar} zeroed={!!workout.zeroConfirmedAt}
              onShoot={(step, index) => {
                if (step.kind === 'zero') {
                  // The zero log is already on the page, above the bouts.
                  document.getElementById('zero-log')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  return
                }
                if (step.kind === 'precision') {
                  setPrecisionDialog({ position: step.position })
                  return
                }
                const steps = workout.template!.steps
                const position = step.position === 'prone' ? 'Prone' : 'Standing'
                const inCombo = steps.filter((s) => s.combo === step.combo)
                setPendingStage({
                  index, position: step.position,
                  ...(step.combo
                    ? {
                        label: `Combo ${step.combo}, bout ${steps.slice(0, index + 1).filter((s) => s.combo === step.combo).length} of ${inCombo.length} — ${position}`,
                        comboId: comboIdFor(steps, entries, index) ?? uuid(),
                      }
                    : { label: `${position} metal` }),
                })
                setEditingMetal(null)
                setMode('addMetal')
              }}
            />
          )}
          {!showChooser && entries.length === 0 && workoutPending.length === 0 && !workout.template && !nationalTest && <p className="meta">Nothing added yet.</p>}
          {!showChooser && loosePending.length > 0 && (
            <p className="meta" style={{ margin: '0 0 6px' }}>
              Bouts waiting on a target photo were shot but not collected. Collect them only once the range is closed and safe.
            </p>
          )}
          {!showChooser && pendingError && <div className="notice error">{pendingError}</div>}
          {/* In the order it happened, so a precision bout shot between two metal bouts sits between them. */}
          {!showChooser && timeline(entries, loosePending, nationalTest).map((entry) => {
            if ('test' in entry) {
              return <NationalTestCard key={entry.test.id} test={entry.test} bouts={precisionBouts} onOpen={() => setMode('nationalTest')} />
            }
            if ('pending' in entry) {
              const p = entry.pending
              return (
                <PendingRow
                  key={p.id} target={p}
                  onPhotograph={() => { setCapture({ position: p.position, pending: p }); setMode('addPrecision') }}
                  onRemove={onDeletePending ? () => {
                    if (!confirm('Remove this bout? It was shot but has no target photo.')) return
                    void onDeletePending(p.id).catch((e) => setPendingError(errorMessage(e, 'Could not remove it.')))
                  } : undefined}
                />
              )
            }
            const item = entry.group
            if ('rounds' in item) {
              // The running combo is shown above the bout buttons, in the combo box.
              return item.comboId === activeComboId ? null : (
                <ComboRow
                  key={item.comboId}
                  targetZone={item.targetZone}
                  rounds={item.rounds}
                  onEditRound={(r) => { setEditingMetal(r); setMode('addMetal') }}
                  onDeleted={onDataChanged}
                />
              )
            }
            return item.kind === 'precision' ? (
              <PrecisionRow key={item.id} bout={item} workout={workout} onDeleted={onDataChanged} />
            ) : (
              <MetalRow
                key={item.id}
                bout={item}
                onEdit={() => { setEditingMetal(item); setMode('addMetal') }}
                onDeleted={onDataChanged}
              />
            )
          })}

          {!showChooser && (
            <>
            {/* The combo box: a way to start a combo, which then becomes that combo's list of rounds. */}
            {activeComboId ? (
              <ComboRow
                targetZone={activeComboZone}
                rounds={metalBouts.filter((b) => b.comboId === activeComboId)}
                onEditRound={(r) => { setEditingMetal(r); setMode('addMetal') }}
                onDeleted={onDataChanged}
                onEnd={endCombo}
              />
            ) : (
              <div className="card tight row" style={{ alignItems: 'center', gap: 10 }}>
                <div style={{ flex: 1, lineHeight: 1.25 }}>
                  <strong>Combo</strong>
                  <div className="meta">Repeated ski-and-shoot bouts</div>
                </div>
                <button className="primary" style={{ flex: 'none', width: '50%', padding: '9px 0' }} onClick={() => setStartingCombo(true)}>Start a combo</button>
              </div>
            )}

            <div className="row" style={{ marginTop: 14 }}>
              <button className="primary" onClick={() => { setEditingMetal(null); setMode('addMetal') }}>+ Metal bout</button>
              <button className="primary" onClick={() => setPrecisionDialog({})}>+ Precision bout</button>
            </div>

            {testError && !showChooser && <div className="notice error" style={{ marginTop: 10 }}>{testError}</div>}

            {startingCombo && (
              <StartComboDialog
                onCancel={() => setStartingCombo(false)}
                onStart={(zone) => {
                  setActiveComboId(uuid())
                  setActiveComboZone(zone)
                  setStartingCombo(false)
                }}
              />
            )}

            </>
          )}
        </>
      )}

      <h2>Notes</h2>
      <textarea
        value={workout.notes ?? ''}
        placeholder="How the whole session went, what to try next time…"
        onChange={(e) => onWorkoutChanged({ ...workout, notes: e.target.value })}
      />

      <div className="row" style={{ marginTop: 10 }}>
        <button
          className="secondary danger" style={{ flex: 'none', width: 44, padding: '13px 0' }}
          aria-label="Cancel session" title="Cancel session" onClick={handleCancel}
        >
          <TrashIcon />
        </button>
        <button className="confirm" onClick={finishSession}>{workout.raceType ? 'Complete race' : 'Complete session'}</button>
      </div>
      {precisionDialog && (
        <PrecisionChoiceDialog
          position={precisionDialog.position}
          onCancel={() => setPrecisionDialog(null)}
          onLater={async (position) => {
            setPendingError('')
            try {
              if (!onMarkPending) throw new Error('Not available here.')
              await onMarkPending(workout.id, position)
              setPrecisionDialog(null)
            } catch (e) {
              setPendingError(errorMessage(e, 'Could not record the bout. Check your connection and try again.'))
              setPrecisionDialog(null)
            }
          }}
          onNow={(position) => { setCapture({ position: precisionDialog.position ?? position }); setPrecisionDialog(null); setMode('addPrecision') }}
        />
      )}
    </>
  )
}
