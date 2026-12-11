import { useEffect, useState } from 'react'
import type { MetalBout, Workout } from '../lib/types'
import { putMetalBout, putWorkout } from '../lib/db'
import { errorMessage } from '../lib/errors'
import { courseKmFor, lapKm, parseKm, shiftStageTimes } from '../lib/race'
import { fromLocalInput, toLocalInput } from '../lib/time'

/** A race's date and lap length. Each saves when you leave its box (not on every keystroke: a date being typed
 *  passes through nonsense years). Changing the date moves the race's stage bouts with it. */
export function RaceDetails({
  workout, stages, onSaved, parentSaves, children,
}: {
  workout: Workout
  /** The race's metal bouts. */
  stages: MetalBout[]
  onSaved: (next: Workout) => void
  /** The running session stores the workout itself, and needs the change at once: leaving the
   *  lap box by tapping a format must not undo the tap when the save comes back. */
  parentSaves?: boolean
  /** Shown beside the lap box, which then takes only the width a number needs. */
  children?: React.ReactNode
}) {
  const [date, setDate] = useState(toLocalInput(workout.startedAt))
  const type = workout.raceType ?? 'sprint'
  const savedLap = lapKm(workout.courseKm, type)
  const [km, setKm] = useState(savedLap ? String(savedLap) : '')
  const [error, setError] = useState('')

  useEffect(() => setDate(toLocalInput(workout.startedAt)), [workout.startedAt])
  useEffect(() => setKm(savedLap ? String(savedLap) : ''), [savedLap])

  async function save(next: Workout) {
    setError('')
    try {
      await putWorkout(next)
      for (const b of shiftStageTimes(stages, workout.startedAt, next.startedAt)) await putMetalBout(b)
      onSaved(next)
    } catch (e) {
      setError(errorMessage(e, 'Could not save that. Check your connection and try again.'))
    }
  }

  function commitDate() {
    const startedAt = fromLocalInput(date)
    // A half-typed year is not a date to save.
    if (!startedAt || new Date(startedAt).getFullYear() < 2000) {
      setDate(toLocalInput(workout.startedAt))
      return
    }
    if (toLocalInput(workout.startedAt) !== date) void save({ ...workout, startedAt })
  }

  function commitKm() {
    const lap = parseKm(km)
    if (lap === undefined || (lap ?? 0) > 20) {
      setError('Lap length is a number of kilometres, such as 2.5.')
      return
    }
    setError('')
    // Compared as laps, so a course that does not divide evenly is not rewritten just by looking at it.
    if (lap === savedLap) return
    const next = { ...workout, courseKm: courseKmFor(lap, type) }
    if (parentSaves) onSaved(next)
    else void save(next)
  }

  return (
    <>
      <label className="field">
        <span>Race date and time</span>
        <input type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} onBlur={commitDate} />
      </label>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 14 }}>
        <label className="field" style={{ marginBottom: 0, flex: children ? '0 0 128px' : 1 }}>
          <span>Lap length (km)</span>
          <input type="text" inputMode="decimal" placeholder="e.g. 2.5" value={km} onChange={(e) => setKm(e.target.value)} onBlur={commitKm} />
        </label>
        {children}
      </div>
      {error && <div className="notice error" style={{ marginTop: 10 }}>{error}</div>}
    </>
  )
}
