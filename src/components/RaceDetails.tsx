import { useEffect, useState } from 'react'
import type { MetalBout, Workout } from '../lib/types'
import { putMetalBout, putWorkout } from '../lib/db'
import { errorMessage } from '../lib/errors'
import { parseKm, shiftStageTimes } from '../lib/race'
import { fromLocalInput, toLocalInput } from '../lib/time'

/** A race's date and course length. Each saves when you leave its box (not on every keystroke: a date being typed
 *  passes through nonsense years). Changing the date moves the race's stage bouts with it. */
export function RaceDetails({
  workout, stages, onSaved,
}: {
  workout: Workout
  /** The race's metal bouts. */
  stages: MetalBout[]
  onSaved: (next: Workout) => void
}) {
  const [date, setDate] = useState(toLocalInput(workout.startedAt))
  const [km, setKm] = useState(workout.courseKm ? String(workout.courseKm) : '')
  const [error, setError] = useState('')

  useEffect(() => setDate(toLocalInput(workout.startedAt)), [workout.startedAt])
  useEffect(() => setKm(workout.courseKm ? String(workout.courseKm) : ''), [workout.courseKm])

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
    const courseKm = parseKm(km)
    if (courseKm === undefined) {
      setError('Course length is a number of kilometres, such as 7.5.')
      return
    }
    setError('')
    if (courseKm !== (workout.courseKm ?? null)) void save({ ...workout, courseKm })
  }

  return (
    <>
      <label className="field">
        <span>Race date and time</span>
        <input type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} onBlur={commitDate} />
      </label>
      <label className="field" style={{ marginBottom: 0 }}>
        <span>Course length (km)</span>
        <input type="text" inputMode="decimal" placeholder="e.g. 7.5" value={km} onChange={(e) => setKm(e.target.value)} onBlur={commitKm} />
      </label>
      {error && <div className="notice error" style={{ marginTop: 10 }}>{error}</div>}
    </>
  )
}
