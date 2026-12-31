import { useState } from 'react'
import { earlierSessions, facts, focusOf, followUp, measures, shotCue, strengths, trends, type Focus } from '../lib/camera/coach'
import { DISC_DIAMETER_MM, targetCentre, TARGET_NAMES } from '../lib/sensor'
import { DRILLS } from '../lib/training'
import type { Position, SensorSession, SensorShot } from '../lib/types'

/** One shot's disc, close up, with the path of the aim: how it came in, the last third of a second before the
 *  trigger broke, and what the rifle did after. */
export function ShotTrace({ shot, position, rough = false }: { shot: SensorShot; position: Position; rough?: boolean }) {
  // While the zero is being set nothing says where the disc is, so only the shape of the path, around the shot, is shown.
  const c = rough ? { x: shot.x, y: shot.y } : targetCentre(shot.target)
  const radius = DISC_DIAMETER_MM[position] / 2
  const trace = shot.camera?.trace ?? []
  // Wide enough for the disc and everything near the shot; a swing from far away just runs off the edge.
  const near = trace.filter((p) => p[0] >= -600)
  const reach = Math.min(radius * 4, Math.max(radius * 1.5, ...near.map((p) => Math.hypot(p[1] - c.x, p[2] - c.y)), Math.hypot(shot.x - c.x, shot.y - c.y))) * 1.1
  const k = reach / 100
  const line = (from: number, to: number) => trace.filter((p) => p[0] >= from && p[0] <= to).map((p) => `${p[1].toFixed(2)},${(-p[2]).toFixed(2)}`).join(' ')
  return (
    <svg className="cam-trace" viewBox={`${c.x - reach} ${-c.y - reach} ${reach * 2} ${reach * 2}`} role="img"
      aria-label={`The path of the aim around shot ${shot.n}`}>
      {!rough && <circle cx={c.x} cy={-c.y} r={radius} className="ct-disc" />}
      {!rough && <path d={`M${c.x - reach},${-c.y} h${reach * 2} M${c.x},${-c.y - reach} v${reach * 2}`} className="ct-cross" />}
      {trace.length > 1 && <polyline points={line(-1500, -300)} className="ct-approach" />}
      {trace.length > 1 && <polyline points={line(-300, 0)} className="ct-hold" />}
      {trace.length > 1 && <polyline points={line(0, 500)} className="ct-after" />}
      <circle cx={shot.x} cy={-shot.y} r={4.5 * k} className={rough ? 'st-shot rough' : shot.hit ? 'st-shot hit' : 'st-shot miss'} />
    </svg>
  )
}

const TraceKey = () => (
  <p className="meta cam-key">
    <span className="k-approach">Coming in</span><span className="k-hold">Last 0.3 s</span><span className="k-after">After</span>
  </p>
)

/** The shot just fired, big enough to read from the mat. */
export function ShotCard({ shot, position, zeroing = false }: { shot: SensorShot; position: Position; zeroing?: boolean }) {
  const f = facts(shot)
  const cue = shotCue(f, position, zeroing)
  return (
    <div className={`cam-shot ${cue.tone}`} aria-live="polite">
      <div>
        <div className="sg-step">Shot {shot.n}{zeroing ? '' : ` · ${TARGET_NAMES[shot.target]} · ${shot.hit ? 'hit' : 'miss'}`}</div>
        <div className="cam-title">{cue.title}</div>
        <p className="meta">{cue.detail}</p>
      </div>
      <div>
        <ShotTrace shot={shot} position={position} rough={zeroing} />
        {shot.camera?.trace.length ? <TraceKey /> : null}
        {zeroing && <p className="meta">Path only until the zero is set.</p>}
      </div>
    </div>
  )
}

/** Every shot's path, small, to tap and see close up. */
function ShotThumbs({ shots, position, chosen, onPick, zeroing = false }: {
  shots: SensorShot[]
  position: Position
  chosen: number | null
  onPick: (n: number) => void
  zeroing?: boolean
}) {
  return (
    <>
      {shots.map((s) => (
        <button key={s.n} type="button" className={`cam-thumb ${zeroing ? '' : s.hit ? 'hit' : 'miss'}`} aria-pressed={chosen === s.n}
          aria-label={`Shot ${s.n}${zeroing ? '' : s.hit ? ', hit' : ', miss'}`} onClick={() => onPick(s.n)}>
          <ShotTrace shot={s} position={position} rough={zeroing} />
          <span>{s.n}{zeroing ? '' : ` · ${TARGET_NAMES[s.target][0]}`}</span>
        </button>
      ))}
    </>
  )
}

/** While shooting: the latest shot close up, with the earlier ones a tap away, newest first. A new shot takes over. */
export function ShotBrowser({ shots, position, zeroing = false }: { shots: SensorShot[]; position: Position; zeroing?: boolean }) {
  const [picked, setPicked] = useState<{ n: number; of: number } | null>(null)
  const latest = shots[shots.length - 1]
  if (!latest) return null
  const chosen = (picked?.of === shots.length && shots.find((s) => s.n === picked.n)) || latest
  return (
    <>
      <ShotCard shot={chosen} position={position} zeroing={zeroing} />
      {shots.length > 1 && (
        <div className="cam-strip" aria-label="Earlier shots, newest first">
          <ShotThumbs shots={[...shots].reverse()} position={position} chosen={chosen.n} zeroing={zeroing} onPick={(n) => setPicked({ n, of: shots.length })} />
        </div>
      )}
    </>
  )
}

function FocusCard({ focus }: { focus: Focus }) {
  const [open, setOpen] = useState(false)
  const drill = DRILLS.find((d) => d.id === focus.drillId)
  return (
    <div className="cam-focus">
      <div className="sg-step">Work on this</div>
      <div className="cam-title">{focus.title}</div>
      <p><strong>{focus.evidence}</strong> {focus.meaning}</p>
      <p>{focus.next}</p>
      {drill && (
        <>
          <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide the drill' : `Drill: ${drill.name}, ${drill.minutes} min`}</button>
          {open && <ol className="meta">{drill.steps.map((s) => <li key={s}>{s}</li>)}</ol>}
        </>
      )}
    </div>
  )
}

/** What to carry into the next shots, from the last finished session in this position. */
export function LastTime({ history, position }: { history: SensorSession[]; position: Position }) {
  const last = earlierSessions(history, position)[0]
  const focus = last && focusOf(last.shots, position)
  if (!focus) return null
  return (
    <div className="cam-focus">
      <div className="sg-step">From last time ({position})</div>
      <div className="cam-title">{focus.title}</div>
      <p className="meta">{focus.evidence} {focus.next}</p>
    </div>
  )
}

/** A whole session, or as much of it as has been shot: the one thing to work on, what is going well, whether last
 *  time's point has moved, and every shot with its path. */
export function CameraReview({ shots, position, history = [], startedAt, showShots = true }: {
  shots: SensorShot[]
  position: Position
  history?: SensorSession[]
  /** When this session began, so it is only compared with ones before it. */
  startedAt?: string
  showShots?: boolean
}) {
  const [picked, setPicked] = useState<number | null>(null)
  if (!shots.length) return null
  const m = measures(shots, position)
  const focus = focusOf(shots, position)
  const before = earlierSessions(history, position, startedAt)[0]
  const moved = before ? followUp(shots, before) : null
  const good = strengths(shots, position)
  const chosen = shots.find((s) => s.n === picked)
  const figure = (label: string, value: number | null, unit = ' mm') => (
    <div><span className="cam-figure">{value === null ? '–' : `${Math.round(value)}${unit}`}</span><span className="meta">{label}</span></div>
  )
  return (
    <div className="cam-review">
      <div className="cam-figures">
        {figure(m.selfZeroed ? `of ${m.shots} grouped on the disc` : `of ${m.shots} hit`, m.hits, '')}
        {figure('hold wander', m.hold)}
        {figure('jump at release', m.jump)}
        {figure('after the shot', m.follow)}
      </div>

      {m.selfZeroed && <p className="meta">No calibration: the zero comes from your own shots, so this shows how tightly you grouped, not where your sights point. Calibrate before shooting to check that.</p>}

      {focus ? <FocusCard focus={focus} />
        : <p className="meta">{shots.length < 5 ? 'Shoot five before reading anything into it.' : 'Nothing stands out as a repeated fault. Keep the same routine.'}</p>}

      {moved && <p className="notice">Last time: {moved.title.toLowerCase()}. {moved.better === null && shots.length < 5 ? '' : moved.text}</p>}
      {good.map((g) => <p key={g} className="meta cam-good">✓ {g}</p>)}
      {trends(shots, position).map((t) => <p key={t} className="meta">{t}</p>)}

      {showShots && (
        <>
          <h3>Shot by shot</h3>
          <p className="meta">Tap a shot to see it close up.</p>
          <div className="cam-grid">
            <ShotThumbs shots={shots} position={position} chosen={picked} onPick={(n) => setPicked(picked === n ? null : n)} />
          </div>
          {chosen && <ShotCard shot={chosen} position={position} />}
        </>
      )}
    </div>
  )
}
