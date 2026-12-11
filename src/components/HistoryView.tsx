import { checkinText, tagsText } from '../lib/sessionFeel'
import { useEffect, useState } from 'react'
import { clickSummary } from '../lib/clicks'
import type { Bout, MetalBout, NationalTest, SensorSession, Settings, Workout } from '../lib/types'
import { RACE_TYPE_LABEL, faceById } from '../lib/types'
import { DISCS_PER_METAL_BOUT, comboLabel, groupEntries, hitCount, hitsOf } from '../lib/metal'
import { singleCombo } from '../lib/metalSummary'
import { RaceDetails } from './RaceDetails'
import { formatLaps } from '../lib/race'
import { boutImageUrl, boutThumbUrls, deleteBout, deleteMetalBout, deleteSensorSession, deleteWorkout, putWorkout } from '../lib/db'
import { devModeOn, makeWorkoutLive } from '../lib/dev'
import { errorMessage } from '../lib/errors'
import { ResultsView } from './ResultsView'
import { MiniTargets } from './MiniTargets'
import { ShareSheet } from './ShareSheet'
import { SensorSessionCard } from './SensorSessionCard'
import { buildCoachContext, isRangeOrRace, localDate } from '../lib/coachContext'
import { downloadJson } from '../lib/download'
import { NationalTestSummary } from './NationalTestView'
import { testBouts } from '../lib/nationalTest'
import { fromLocalInput, rangeTimeNote, toLocalInput } from '../lib/time'
import { DownloadIcon, GoArrow, PencilIcon, PlusIcon, ShareIcon, TrashIcon } from './icons'

const fmt = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

const WIND_LABEL: Record<Workout['wind'], string> = { none: 'No wind', light: 'Light wind', moderate: 'Moderate wind', strong: 'Strong wind' }

/** Feedback a coach left on a workout, plus the form to add another — the
 *  one write a read-only coach view is allowed. Hidden entirely when there
 *  is nothing to show and no one who can add anything. */
function CoachNotesCard({
  workout,
  onAdd,
}: {
  workout: Workout
  onAdd?: (workoutId: string, note: string) => Promise<void>
}) {
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  if (workout.coachNotes.length === 0 && !onAdd) return null

  async function submit() {
    if (!onAdd || !note.trim()) return
    setSaving(true)
    try {
      await onAdd(workout.id, note.trim())
      setNote('')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="card">
      <h3>Coach notes</h3>
      {workout.coachNotes.length === 0 && <p className="meta" style={{ marginTop: 0 }}>Nothing left yet.</p>}
      {workout.coachNotes.map((n) => (
        <div key={n.id} style={{ marginBottom: 10 }}>
          <p style={{ margin: 0 }}>{n.note}</p>
          <p className="meta" style={{ margin: 0 }}>{n.coachName} · {fmt(n.createdAt)}</p>
        </div>
      ))}
      {onAdd && (
        <div style={{ marginTop: workout.coachNotes.length > 0 ? 14 : 0 }}>
          <label className="field" style={{ marginBottom: 8 }}>
            <span>Add a note<small>Visible to the athlete and any other coach on their club.</small></span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button className="secondary" onClick={() => void submit()} disabled={saving || !note.trim()}>
            {saving ? 'Saving…' : 'Add note'}
          </button>
        </div>
      )}
    </div>
  )
}

/** Edit a saved dry-fire session: its name, when it started, the minutes and the notes. The
 *  minutes matter most: they are what the Dry-fire totals in Analysis add up, and a session saved
 *  without them could not be corrected afterwards. */
function DryfireEditor({ workout, onSaved, onCancel }: { workout: Workout; onSaved: () => void; onCancel: () => void }) {
  const [name, setName] = useState(workout.name ?? '')
  const [started, setStarted] = useState(toLocalInput(workout.startedAt))
  const [minutes, setMinutes] = useState(workout.dryfireMinutes ? String(workout.dryfireMinutes) : '')
  const [notes, setNotes] = useState(workout.notes ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    const startedAt = fromLocalInput(started)
    if (!startedAt) {
      setError('Enter a valid start date and time.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await putWorkout({ ...workout, name: name.trim(), startedAt, dryfireMinutes: Math.max(0, Math.round(Number(minutes) || 0)), notes })
      onSaved()
    } catch (e) {
      setError(errorMessage(e, 'Could not save the changes. Check your connection and try again.'))
      setSaving(false)
    }
  }

  return (
    <div className="card">
      <h3>Edit session</h3>
      <label className="field">
        <span>Name<small>Optional — shown instead of the date.</small></span>
        <input type="text" value={name} placeholder={fmt(workout.startedAt)} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>Started</span>
        <input type="datetime-local" value={started} onChange={(e) => setStarted(e.target.value)} />
      </label>
      <label className="field">
        <span>Minutes</span>
        <input type="number" inputMode="numeric" min={0} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
      </label>
      <label className="field">
        <span>Notes</span>
        <textarea value={notes} placeholder="How it went, what to try next time…" onChange={(e) => setNotes(e.target.value)} />
      </label>
      {error && <p className="meta" role="alert" style={{ color: 'var(--bad, #c0392b)' }}>{error}</p>}
      <div className="row">
        <button className="secondary" onClick={onCancel} disabled={saving}>Cancel</button>
        <button className="confirm" onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
      </div>
    </div>
  )
}

interface Props {
  workouts: Workout[]
  bouts: Bout[]
  metalBouts: MetalBout[]
  settings: Settings
  onChanged: () => void
  /** True when viewing someone else's history (a coach on their roster) —
   *  hides every delete and bulk-select action, since nothing here can be
   *  written by the viewer except a coach note. */
  readOnly?: boolean
  /** Present only for a coach viewing a linked athlete — lets them leave
   *  feedback on a specific workout, the one write allowed in read-only
   *  mode. Omitted entirely for an athlete looking at their own history. */
  onAddCoachNote?: (workoutId: string, note: string) => Promise<void>
  /** Saved sensor sessions, shown on the dry-fire workouts they belong to. */
  sensorSessions?: SensorSession[]
  /** Saved National Team tests, shown on the workouts they belong to. */
  nationalTests?: NationalTest[]
}

/** Saves this one workout's metal results, zero clicks and wind as a
 *  coach-context file for another app. Open to a coach reading an athlete's
 *  history too: it's the same training they can already see, as a file
 *  instead of a screen. Range and race sessions only — a dry-fire session
 *  has none of the three, so it never gets one. */
function ExportContextButton({ workout, metalBouts }: { workout: Workout; metalBouts: MetalBout[] }) {
  if (!isRangeOrRace(workout)) return null
  return (
    <button
      className="secondary" style={{ flex: 'none', width: 44, padding: '13px 0' }}
      aria-label="Export this workout's context as JSON"
      title="Export metal results, zero clicks and wind as JSON"
      onClick={() => downloadJson(
        `coach-context-${localDate(workout.startedAt)}.json`,
        JSON.stringify(buildCoachContext([workout], metalBouts), null, 2),
      )}
    >
      <DownloadIcon />
    </button>
  )
}

/** Dev mode only: promote this test workout to live data, next to the bin. */
function MakeLiveButton({ workoutId, onDone }: { workoutId: string; onDone: () => void }) {
  if (!devModeOn()) return null
  return (
    <button
      className="secondary dev-switch" style={{ flex: 'none', width: 44, padding: '13px 0' }}
      aria-label="Make this workout live" title="Make this workout live"
      onClick={async () => {
        if (!confirm(
          'Make this workout live?\n\nIt leaves dev mode and becomes real data: your coaches can see it, ' +
          'and it counts in your analysis. Its bouts come with it. You can then share it to the club.',
        )) return
        try {
          await makeWorkoutLive(workoutId)
          onDone()
        } catch (e) {
          alert(errorMessage(e, 'Could not make that workout live. Check your connection and try again.'))
        }
      }}
    >
      <PlusIcon />
    </button>
  )
}

export function HistoryView({ workouts, bouts, metalBouts, settings, onChanged, readOnly, onAddCoachNote, sensorSessions = [], nationalTests = [] }: Props) {
  const [openWorkoutId, setOpenWorkoutId] = useState<string | null>(null)
  const [openBoutId, setOpenBoutId] = useState<string | null>(null)
  const [openBoutImage, setOpenBoutImage] = useState<string | null>(null)
  const [photoMissing, setPhotoMissing] = useState(false)
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [selecting, setSelecting] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // What the share sheet is open for: a target, or (no bout) a whole workout.
  // Or a metal card: the session's metal bouts, or one combo's rounds.
  const [sheet, setSheet] = useState<{ bout?: Bout; workout: Workout; metalBouts?: MetalBout[]; combo?: { zone: number | null; rounds: MetalBout[] } } | null>(null)
  const shareSheet = sheet ? <ShareSheet bout={sheet.bout} workout={sheet.workout} metalBouts={sheet.metalBouts} combo={sheet.combo} onClose={() => setSheet(null)} /> : null

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const stopSelecting = () => {
    setSelecting(false)
    setSelected(new Set())
  }

  async function removeSelected() {
    const ids = [...selected]
    if (ids.length === 0) return
    if (!confirm(`Delete ${ids.length} workout${ids.length === 1 ? '' : 's'} and everything shot in ${ids.length === 1 ? 'it' : 'them'}? This cannot be undone.`)) return
    await Promise.all(ids.map(deleteWorkout))
    stopSelecting()
    onChanged()
  }

  useEffect(() => {
    let cancelled = false
    const paths = bouts.map((b) => b.imagePath).filter((p): p is string => p !== null)
    void boutThumbUrls(paths).then((urlByPath) => {
      if (cancelled) return
      const byBoutId: Record<string, string> = {}
      for (const b of bouts) {
        if (b.imagePath && urlByPath[b.imagePath]) byBoutId[b.id] = urlByPath[b.imagePath]
      }
      setThumbs(byBoutId)
    })
    return () => {
      cancelled = true
    }
  }, [bouts])

  const openBout = bouts.find((b) => b.id === openBoutId)

  useEffect(() => {
    if (!openBout?.imagePath) {
      setOpenBoutImage(null)
      return
    }
    let cancelled = false
    setPhotoMissing(false)
    void boutImageUrl(openBout.imagePath).then((url) => {
      if (cancelled) return
      setOpenBoutImage(url)
      setPhotoMissing(url === null)
    })
    return () => {
      cancelled = true
    }
  }, [openBout?.imagePath])

  if (openBout) {
    const boutWorkout = workouts.find((w) => w.id === openBout.workoutId)
    return (
      <>
        <button className="link" onClick={() => setOpenBoutId(null)}>← Back to workout</button>
        <h1 style={{ marginTop: 10 }}>{openBout.position === 'prone' ? 'Prone' : 'Standing'}</h1>
        <p className="lede">{fmt(openBout.shotAt)}</p>
        <ResultsView bout={openBout} settings={settings} workout={boutWorkout} imageUrl={openBoutImage} />
        {!readOnly && openBout.imagePath && photoMissing && <p className="meta">The photo is on the device that took it.</p>}
        {shareSheet}
        {!readOnly && (
          <div className="row" style={{ marginTop: 16 }}>
            <button
              className="secondary"
              disabled={!boutWorkout}
              onClick={() => boutWorkout && setSheet({ bout: openBout, workout: boutWorkout })}
            >
              <ShareIcon /> Share
            </button>
            <button
              className="secondary danger"
              onClick={async () => {
                if (!confirm('Delete this bout and its photo? This cannot be undone.')) return
                await deleteBout(openBout.id)
                setOpenBoutId(null)
                onChanged()
              }}
            >
              Delete this bout
            </button>
          </div>
        )}
      </>
    )
  }

  const openWorkout = workouts.find((w) => w.id === openWorkoutId)
  if (openWorkout) {
    const ownBouts = bouts.filter((b) => b.workoutId === openWorkout.id)
    const ownMetal = metalBouts.filter((m) => m.workoutId === openWorkout.id)
    const entries = [...ownBouts, ...ownMetal].sort((a, b) => a.shotAt.localeCompare(b.shotAt))

    if (openWorkout.workoutType === 'dryfire') {
      return (
        <>
          <button className="link" onClick={() => setOpenWorkoutId(null)}>← All workouts</button>
          <hr className="detail-rule" />
          <h1 style={{ marginTop: 14 }}>
            {openWorkout.name || 'Dry-fire session'}
            <span className="pill">Dry-fire</span>
          </h1>
          <p className="lede">{fmt(openWorkout.startedAt)} · {openWorkout.dryfireMinutes} min</p>
          {checkinText(openWorkout.checkin) && <p className="meta checkin-line">How it felt · {checkinText(openWorkout.checkin)}</p>}

          {!readOnly && editingId === openWorkout.id && (
            <DryfireEditor
              workout={openWorkout}
              onCancel={() => setEditingId(null)}
              onSaved={() => { setEditingId(null); onChanged() }}
            />
          )}

          {editingId !== openWorkout.id && openWorkout.notes && (
            <div className="card">
              <h3>Notes</h3>
              <p className="meta" style={{ marginBottom: 0 }}>{openWorkout.notes}</p>
            </div>
          )}

          {sensorSessions.filter((s) => s.workoutId === openWorkout.id).map((s) => (
            <SensorSessionCard
              key={s.id} session={s}
              onDelete={readOnly ? undefined : async () => {
                if (!confirm('Remove this sensor session? Its minutes and note stay in the workout.')) return
                await deleteSensorSession(s.id)
                onChanged()
              }}
            />
          ))}

          {nationalTests.find((t) => t.workoutId === openWorkout.id) && (
          <NationalTestSummary
            bouts={testBouts(nationalTests.find((t) => t.workoutId === openWorkout.id)!, entries.filter((e): e is Bout => e.kind === 'precision'))}
            test={nationalTests.find((t) => t.workoutId === openWorkout.id)!}
          />
        )}

        <CoachNotesCard workout={openWorkout} onAdd={onAddCoachNote} />

          {shareSheet}
          {!readOnly && (
            <div className="row" style={{ marginTop: 10 }}>
              <button
                className="secondary" style={{ flex: 'none', width: 44, padding: '13px 0' }}
                aria-label="Edit this session" title="Edit this session"
                onClick={() => setEditingId(openWorkout.id)}
              >
                <PencilIcon />
              </button>
              <button
                className="secondary danger" style={{ flex: 'none', width: 44, padding: '13px 0' }}
                aria-label="Delete this session" title="Delete this session"
                onClick={async () => {
                  if (!confirm('Delete this dry-fire session?')) return
                  await deleteWorkout(openWorkout.id)
                  setOpenWorkoutId(null)
                  onChanged()
                }}
              >
                <TrashIcon />
              </button>
              <MakeLiveButton workoutId={openWorkout.id} onDone={() => { setOpenWorkoutId(null); onChanged() }} />
              <button className="secondary" onClick={() => setSheet({ workout: openWorkout })}>
                <ShareIcon /> Share workout
              </button>
            </div>
          )}
        </>
      )
    }

    return (
      <>
        <button className="link" onClick={() => setOpenWorkoutId(null)}>← All workouts</button>
        <hr className="detail-rule" />
        <h1 style={{ marginTop: 14 }}>
          {openWorkout.name || 'Workout'}
          {openWorkout.raceType && <span className="pill">{RACE_TYPE_LABEL[openWorkout.raceType]}</span>}
        </h1>
        <p className="lede">
          {fmt(openWorkout.startedAt)}{openWorkout.raceType && openWorkout.courseKm ? ` · ${formatLaps(openWorkout.courseKm, openWorkout.raceType)}` : ''} · {WIND_LABEL[openWorkout.wind]}
          {openWorkout.wind !== 'none' && ` from ${openWorkout.windDirection} o'clock`}
          {openWorkout.clickLog.length > 0 && ` · ${clickSummary(openWorkout.clickLog)}`}
        </p>
        {checkinText(openWorkout.checkin) && <p className="meta checkin-line">How it felt · {checkinText(openWorkout.checkin)}</p>}

        {openWorkout.raceType && !readOnly && (editingId === openWorkout.id ? (
          <div className="card">
            <RaceDetails workout={openWorkout} stages={ownMetal} onSaved={() => onChanged()} />
            <button className="confirm" style={{ marginTop: 12 }} onClick={() => setEditingId(null)}>Done</button>
          </div>
        ) : (
          <p><button className="link" onClick={() => setEditingId(openWorkout.id)}>Edit race date and lap length</button></p>
        ))}

        {openWorkout.notes && (
          <div className="card">
            <h3>Notes</h3>
            <p className="meta" style={{ marginBottom: 0 }}>{openWorkout.notes}</p>
          </div>
        )}

        {openWorkout.weatherNotes && (
          <div className="card">
            <h3>Weather notes</h3>
            <p className="meta" style={{ marginBottom: 0 }}>{openWorkout.weatherNotes}</p>
          </div>
        )}

        {openWorkout.clickLog.length > 0 && (
          <div className="card">
            <h3>Zero clicks logged</h3>
            {openWorkout.clickLog.map((c) => (
              <p key={c.id} className="meta" style={{ marginBottom: 4 }}>
                {c.vertical > 0 && `${c.vertical} click${c.vertical === 1 ? '' : 's'} ${c.verticalDir}`}
                {c.vertical > 0 && c.horizontal > 0 && ', '}
                {c.horizontal > 0 && `${c.horizontal} click${c.horizontal === 1 ? '' : 's'} ${c.horizontalDir}`}
                {c.vertical === 0 && c.horizontal === 0 && 'No movement'}
                {c.clips > 0 && ` · ${c.clips} clip${c.clips === 1 ? '' : 's'} to confirm`}
                {c.note && ` — ${c.note}`}
              </p>
            ))}
          </div>
        )}

        <CoachNotesCard workout={openWorkout} onAdd={onAddCoachNote} />

        <h2>Entries</h2>
        {entries.length === 0 && <p className="meta">Nothing was added to this workout.</p>}
        {groupEntries(entries).map((e) =>
          'rounds' in e ? (
            <div key={e.comboId} className="card">
              <div className="title" style={{ marginBottom: 8, display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  {comboLabel(e.targetZone)} · {e.rounds.length} bout{e.rounds.length === 1 ? '' : 's'} ·{' '}
                  {e.rounds.reduce((n, r) => n + hitCount(hitsOf(r)), 0)}/{e.rounds.length * DISCS_PER_METAL_BOUT} hits
                </span>
                {!readOnly && (
                  <button
                    className="link" style={{ flex: 'none' }}
                    aria-label="Share this combo as an image" title="Share this combo as an image"
                    onClick={() => setSheet({ workout: openWorkout, combo: { zone: e.targetZone, rounds: e.rounds } })}
                  >
                    <ShareIcon />
                  </button>
                )}
              </div>
              {e.rounds.map((r, i) => (
                <div key={r.id} className="row" style={{ alignItems: 'center', marginBottom: 4 }}>
                  <span className="meta" style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <MiniTargets hits={hitsOf(r)} />
                    Bout {i + 1} · {r.position} · {hitCount(hitsOf(r))}/{DISCS_PER_METAL_BOUT}
                    {r.heartRate > 0 && ` · ${r.heartRate} bpm`}{rangeTimeNote(r.rangeSeconds)}{r.tags?.length ? ` · ${tagsText(r.tags)}` : ''}
                  </span>
                  {!readOnly && (
                    <button
                      className="link danger" style={{ flex: 'none' }}
                      aria-label="Remove"
                      onClick={async () => {
                        if (!confirm('Delete this bout?')) return
                        await deleteMetalBout(r.id)
                        onChanged()
                      }}
                    >
                      <TrashIcon />
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : e.kind === 'precision' ? (
            <div key={e.id} className="boutrow" style={{ cursor: 'default' }}>
              <button
                onClick={() => setOpenBoutId(e.id)}
                style={{
                  display: 'flex', gap: 12, alignItems: 'center', flex: 1, minWidth: 0,
                  background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'inherit',
                  textAlign: 'left', cursor: 'pointer',
                }}
              >
                {thumbs[e.id] ? <img src={thumbs[e.id]} alt="" /> : <div style={{ width: 52, height: 52, borderRadius: 8, background: 'var(--grid)', flex: 'none' }} />}
                <div className="grow">
                  <div className="title">{e.metrics.ringTotal}/{e.metrics.ringPossible} <span className="pill">{e.position}</span><GoArrow /></div>
                  <div className="meta">{fmt(e.shotAt)} · {e.metrics.meanRadius.toFixed(0)} mm mean radius</div>
                  {e.context.tags?.length ? <div className="meta bout-tags-line">Noticed: {tagsText(e.context.tags)}</div> : null}
                </div>
              </button>
              {!readOnly && (
                <button
                  className="link"
                  aria-label="Share this target"
                  onClick={() => setSheet({ bout: e, workout: openWorkout })}
                  style={{ flex: 'none' }}
                >
                  <ShareIcon />
                </button>
              )}
            </div>
          ) : (
            <div key={e.id} className="boutrow" style={{ cursor: 'default' }}>
              <div className="grow">
                <div className="title">{hitCount(hitsOf(e))}/{DISCS_PER_METAL_BOUT} hits <span className="pill">{e.position}</span></div>
                <div className="meta" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <MiniTargets hits={hitsOf(e)} />
                  {fmt(e.shotAt)} · metal{e.heartRate > 0 && ` · ${e.heartRate} bpm on entry`}{rangeTimeNote(e.rangeSeconds)}
                </div>
                {e.tags?.length ? <div className="meta bout-tags-line">Noticed: {tagsText(e.tags)}</div> : null}
              </div>
              {!readOnly && (
                <button
                  className="link danger"
                  aria-label="Remove"
                  onClick={async () => {
                    if (!confirm('Delete this metal bout?')) return
                    await deleteMetalBout(e.id)
                    onChanged()
                  }}
                >
                  <TrashIcon />
                </button>
              )}
            </div>
          ),
        )}

        {shareSheet}
        {/* A session that is just one combo already has its combo card, from the icon above: no second card. */}
        {!readOnly && ownMetal.length > 0 && !singleCombo(ownMetal) && (
          <button className="secondary" style={{ marginTop: 16 }} onClick={() => setSheet({ workout: openWorkout, metalBouts: ownMetal })}>
            <ShareIcon /> {openWorkout.raceType ? 'Share race result as image' : 'Share metal session as image'}
          </button>
        )}
        <div className="row" style={{ marginTop: 16 }}>
          {!readOnly && (
            <>
              <button
                className="secondary danger" style={{ flex: 'none', width: 44, padding: '13px 0' }}
                aria-label="Delete this workout" title="Delete this workout"
                onClick={async () => {
                  if (!confirm('Delete this whole workout, its bouts and their photos? This cannot be undone.')) return
                  await deleteWorkout(openWorkout.id)
                  setOpenWorkoutId(null)
                  onChanged()
                }}
              >
                <TrashIcon />
              </button>
              <MakeLiveButton workoutId={openWorkout.id} onDone={() => { setOpenWorkoutId(null); onChanged() }} />
            </>
          )}
          <ExportContextButton workout={openWorkout} metalBouts={metalBouts} />
          {!readOnly && (
            <button className="secondary" onClick={() => setSheet({ workout: openWorkout })}>
              <ShareIcon /> Share workout
            </button>
          )}
        </div>
      </>
    )
  }

  if (workouts.length === 0) {
    return (
      <>
        <div className="empty">
          <p>No workouts yet.</p>
          <p className="meta">Start a workout from the Shoot tab and it will appear here, with trends once you have a few.</p>
        </div>
      </>
    )
  }

  const total = bouts.reduce((n, b) => n + b.shots.length, 0)
  const metalShots = metalBouts.length * DISCS_PER_METAL_BOUT
  const sortedWorkouts = [...workouts].sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  const mixedFaces = new Set(bouts.map((b) => b.targetFaceId)).size > 1

  return (
    <>
      <p className="lede" style={{ marginTop: 0 }}>
        {workouts.length} workout{workouts.length === 1 ? '' : 's'}, {bouts.length} precision bout{bouts.length === 1 ? '' : 's'}
        {' '}({total} shot{total === 1 ? '' : 's'}), {metalBouts.length} metal bout{metalBouts.length === 1 ? '' : 's'}
        {' '}({metalShots} shot{metalShots === 1 ? '' : 's'}). The breakdown and trends are in Analysis.
      </p>

      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, margin: '24px 0 8px' }}>
        <h2 style={{ margin: 0 }}>Workouts</h2>
        {!readOnly && (
          <button className="link" onClick={() => (selecting ? stopSelecting() : setSelecting(true))}>
            {selecting ? 'Cancel' : 'Select'}
          </button>
        )}
      </div>
      {sortedWorkouts.map((w) => {
        const ownBouts = bouts.filter((b) => b.workoutId === w.id)
        const ownMetal = metalBouts.filter((m) => m.workoutId === w.id)
        return (
          <button
            key={w.id}
            className="boutrow"
            aria-pressed={selecting ? selected.has(w.id) : undefined}
            onClick={() => (selecting ? toggle(w.id) : setOpenWorkoutId(w.id))}
          >
            {selecting && (
              <span className={`tick ${selected.has(w.id) ? 'on' : ''}`} aria-hidden="true">
                {selected.has(w.id) ? '✓' : ''}
              </span>
            )}
            <div className="grow">
              <div className="title">
                {w.name || fmt(w.startedAt)}
                {w.workoutType === 'dryfire' && <span className="pill">Dry-fire</span>}
                {sensorSessions.some((s) => s.workoutId === w.id) && <span className="pill">Sensor</span>}
                {w.raceType && <span className="pill">{RACE_TYPE_LABEL[w.raceType]}</span>}
                {w.wind !== 'none' && <span className="pill">{w.wind} wind</span>}
                {!selecting && <GoArrow />}
              </div>
              <div className="meta">
                {w.name && `${fmt(w.startedAt)} · `}
                {w.workoutType === 'dryfire'
                  ? `${w.dryfireMinutes} min`
                  : <>{ownBouts.length} precision · {ownMetal.length} metal</>}
                {mixedFaces && ownBouts.length > 0 && ` · ${faceById(ownBouts[0].targetFaceId).name}`}
              </div>
            </div>
          </button>
        )
      })}

      {selecting && (
        <div className="selectbar">
          <span className="meta">{selected.size} selected</span>
          <button className="secondary danger" disabled={selected.size === 0} onClick={removeSelected}>
            Delete
          </button>
        </div>
      )}
    </>
  )
}
