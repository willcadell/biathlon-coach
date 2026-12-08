import { useEffect, useState } from 'react'
import { platformStats, type PlatformStats } from '../lib/platformAdmin'
import { errorMessage } from '../lib/errors'

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const KIND: Record<string, string> = { error: 'App error', server_error: 'Site error', request_failed: 'Request failed' }

/** "Site error 526", "Request failed, no connection". */
export function problemLabel(kind: string, status: number | null): string {
  const name = KIND[kind] ?? kind
  if (status) return `${name} ${status}`
  return kind === 'request_failed' ? `${name}, no connection` : name
}

function Tile({ label, value }: { label: string; value: number }) {
  return (
    <div className="stat">
      <div className="k">{label}</div>
      <div className="v">{value}</div>
    </div>
  )
}

/** The operator's view: who has signed up, how much the app is used, and what has been going wrong. */
export function PlatformOverview() {
  const [stats, setStats] = useState<PlatformStats | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    void platformStats().then(setStats).catch((e) => setError(errorMessage(e, 'Could not load the figures. Check your connection and try again.')))
  }, [])

  if (error) return <div className="notice error">{error}</div>
  if (!stats) return <p className="meta">Loading the figures…</p>

  const most = Math.max(1, ...stats.weeks.map((w) => w.workouts))
  return (
    <>
      <h2>Overview</h2>
      <div className="stats" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        <Tile label="Accounts" value={stats.totals.accounts} />
        <Tile label="Active 7 days" value={stats.active7} />
        <Tile label="Active 30 days" value={stats.active30} />
        <Tile label="Athletes" value={stats.totals.athletes} />
        <Tile label="Coaches" value={stats.totals.coaches} />
        <Tile label="Clubs" value={stats.totals.clubs} />
      </div>

      <h2>Use, by week</h2>
      <div className="card" style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
          <thead>
            <tr style={{ textAlign: 'right', color: 'var(--text-muted)' }}>
              <th style={{ textAlign: 'left' }}>Week of</th><th>Sign-ups</th><th>Workouts</th><th>Precision</th><th>Metal</th>
            </tr>
          </thead>
          <tbody>
            {[...stats.weeks].reverse().map((w) => (
              <tr key={w.week} style={{ textAlign: 'right', borderTop: '1px solid var(--border)' }}>
                <td style={{ textAlign: 'left', padding: '4px 0' }}>{day(`${w.week}T12:00:00`)}</td>
                <td>{w.signups}</td>
                <td style={{ background: `linear-gradient(to left, color-mix(in srgb, var(--series-1) 22%, transparent) ${(w.workouts / most) * 100}%, transparent 0)` }}>{w.workouts}</td>
                <td>{w.precision}</td>
                <td>{w.metal}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Sign-ups</h2>
      {stats.signups.map((s, i) => (
        <div key={i} className="boutrow" style={{ cursor: 'default' }}>
          <div className="grow">
            <div className="title">
              {s.name || 'No name'}
              {s.athlete && <span className="pill" style={{ marginLeft: 8 }}>athlete</span>}
              {s.coach && <span className="pill" style={{ marginLeft: 6 }}>coach</span>}
            </div>
            <div className="meta">
              Joined {day(s.joined)}{s.club ? ` · ${s.club}` : ''} · {s.workouts} workout{s.workouts === 1 ? '' : 's'}
              {s.lastActive ? ` · last active ${day(s.lastActive)}` : ' · not used yet'}
            </div>
          </div>
        </div>
      ))}

      <h2>Problems, last 7 days</h2>
      {stats.problems.counts.length === 0 && <p className="meta">Nothing recorded.</p>}
      {stats.problems.counts.length > 0 && (
        <div className="card">
          {stats.problems.counts.map((c, i) => (
            <p key={i} style={{ margin: '0 0 4px' }}>
              <strong>{problemLabel(c.kind, c.status)}</strong>
              <span className="meta"> · {c.n} time{c.n === 1 ? '' : 's'}, {c.people} {c.people === 1 ? 'person' : 'people'}</span>
            </p>
          ))}
        </div>
      )}
      {stats.problems.latest.length > 0 && (
        <details>
          <summary className="meta" style={{ cursor: 'pointer' }}>Latest {stats.problems.latest.length}</summary>
          {stats.problems.latest.map((e, i) => (
            <p key={i} className="meta" style={{ margin: '6px 0' }}>
              {when(e.at)} · {problemLabel(e.kind, e.status)}{e.name ? ` · ${e.name}` : ''}{e.detail ? <><br />{e.detail}</> : null}
            </p>
          ))}
        </details>
      )}
    </>
  )
}
