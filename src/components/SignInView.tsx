import { useState, type ReactNode } from 'react'
import { setRoleIntent, signInWithGoogle } from '../lib/auth'
import { computeMetrics } from '../lib/geometry'
import { METAL_TARGETS } from '../lib/metal'
import { DEFAULT_SETTINGS, faceById, settingsContext, type Shot } from '../lib/types'
import {
  AppMark, BookOpenIcon, DryfireIcon, RaceMedalIcon, RangeIcon, TrainingWeekIcon, TrophyIcon,
} from './icons'
import { TargetPlot } from './TargetPlot'

type Role = 'athlete' | 'coach'

// A made-up bout: a tight group sitting low and left. The score and advice shown for it are worked out by the same
// code that reads a real target, so the page can't promise something the app doesn't do.
const SAMPLE_SHOTS: Shot[] = [
  [-16, -9], [-8, -15], [-12, -1], [-20, -13], [-4, -7], [-11, -20], [-17, -2], [-1, -15], [-14, -12], [-9, -5],
].map(([x, y], i) => ({ order: i + 1, mm: { x, y }, bullId: 'example' }))
const SAMPLE_METRICS = computeMetrics(SAMPLE_SHOTS, 'prone', settingsContext(DEFAULT_SETTINGS))

const clicks = (n: number, direction: string) => (n > 0 ? `${n} click${n === 1 ? '' : 's'} ${direction}` : '')

function SampleTarget() {
  const m = SAMPLE_METRICS
  const lost = m.ringTotalIfZeroed - m.ringTotal
  const c = m.correction
  const move = [clicks(c.vertical, c.verticalDir), clicks(c.horizontal, c.horizontalDir)].filter(Boolean).join(' and ')
  return (
    <section className="card landing-sample" aria-label="An example of a scored target">
      <TargetPlot
        shots={SAMPLE_SHOTS} position="prone" metrics={m} size={260}
        face={faceById(DEFAULT_SETTINGS.targetFaceId)} bulletDiameterMm={DEFAULT_SETTINGS.bulletDiameterMm}
      />
      <div>
        <span className="landing-tag">Example</span>
        <div className="hero">{m.ringTotal}<small> / {m.ringPossible}</small></div>
        <h2>Your zero is costing {lost} point{lost === 1 ? '' : 's'}</h2>
        <p>The shooting was good. Move the sight <strong>{move}</strong>.</p>
        <p className="meta">Photograph a target and the shots are found for you, on your phone.</p>
      </div>
    </section>
  )
}

/** The five metal targets as the app draws them: a fallen one is white, a standing one blue. */
function SampleMetal() {
  return (
    <section className="card landing-metal" aria-label="An example of a metal bout">
      <div className="landing-discs" role="img" aria-label="Four of five targets hit; Delta missed">
        {METAL_TARGETS.map((t) => (
          <span key={t} className={t === 'delta' ? 'miss' : ''}>{t[0].toUpperCase()}</span>
        ))}
      </div>
      <p>Tap your hits. Over the season, you will see <strong>which targets you keep missing</strong>: prone and standing.</p>
    </section>
  )
}

function Item({ icon, title, dryfire, children }: { icon: ReactNode; title: string; dryfire?: boolean; children: ReactNode }) {
  return (
    <div className="card">
      <div style={{ color: dryfire ? 'var(--dryfire)' : 'var(--series-1)' }}>{icon}</div>
      <h3>{title}</h3>
      <p className="meta">{children}</p>
    </div>
  )
}

/** The signed-out page. `notice` explains why someone is looking at it when they didn't
 *  choose to be: their session ended on its own. */
export function SignInView({ notice }: { notice?: string }) {
  const [pending, setPending] = useState<Role | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function start(role: Role) {
    setPending(role)
    setError(null)
    setRoleIntent(role)
    const { error } = await signInWithGoogle()
    if (error) {
      setError(error.message)
      setPending(null)
    }
    // On success the page navigates away to Google, so no need to clear pending.
  }

  // At the top for someone coming back, and again at the end for someone who has just read the page.
  const signIn = (
    <div className="landing-signin">
      {(['athlete', 'coach'] as const).map((role) => (
        <button key={role} className="primary" onClick={() => void start(role)} disabled={pending !== null}>
          {pending === role ? 'Opening Google…' : role === 'athlete' ? 'Sign in as an athlete' : 'Sign in as a coach'}
        </button>
      ))}
      <p className="meta">Free. Sign in with Google.</p>
      {error && <div className="notice error">{error}</div>}
    </div>
  )

  return (
    <div className="app">
      <main className="main">
        {/* No tab bar on this screen, so the app-wide bottom padding meant to clear it would leave a dead gap. */}
        <div className="main-inner landing" style={{ paddingBottom: 32 }}>
          {notice && <div className="notice" role="status">{notice}</div>}

          <header>
            <AppMark size={60} />
            <h1>545, Coach!</h1>
            <p className="landing-tagline">What every athlete wants to say.<br />What every coach wants to hear.</p>
            <p>Shooting analysis for biathletes, with or without a coach.</p>
            {signIn}
            <h2 className="landing-highlight">You track all your physical metrics.<br />Now track your <em>shooting metrics</em>.</h2>
          </header>

          <SampleTarget />
          <SampleMetal />

          <div className="landing-grid">
            <Item icon={<RangeIcon size={24} />} title="Range sessions">Precision, metal and combos, with wind and sight clicks.</Item>
            <Item icon={<DryfireIcon size={24} />} title="Dry-fire" dryfire>A timer, and your minutes adding up.</Item>
            <Item icon={<RaceMedalIcon size={24} />} title="Races">Every stage, and this season against last.</Item>
            <Item icon={<TrainingWeekIcon size={24} />} title="Your week">Suggested drills based on your shooting.</Item>
            <Item icon={<BookOpenIcon size={24} />} title="Library">Shooting advice that follows the season.</Item>
            <Item icon={<TrophyIcon size={24} />} title="Goals">Set one, and watch it fill as you train.</Item>
          </div>

          <section className="card">
            <h2>Coaching a club?</h2>
            <p>
              Hand out a join code and see how every athlete is training. Leave notes on their workouts, set
              program goals and post to the club feed.
            </p>
            <a href="/features?for=coach" className="link">What coaches get</a>
          </section>

          <section className="card">
            <h2>Your training is yours</h2>
            <ul>
              <li>Target photos stay on your phone, unless you choose to contribute them.</li>
              <li>A coach sees your training only if you join their club or approve them.</li>
              <li>You can download your training data whenever you like.</li>
              <li>You can delete your account and its data at any time.</li>
            </ul>
          </section>

          <footer>
            {signIn}
            <p className="meta">On an iPhone, tap Share, then <strong>Add to Home Screen</strong>, to keep it like an app.</p>
            <p className="meta">
              <a href="/features">What it does</a>
              {' · '}
              <a href="/privacy">Privacy Policy</a>
              {' · '}
              <a href="/terms">Terms and Conditions</a>
              {' · '}
              <a href="mailto:545coach@proton.me">Contact</a>
            </p>
          </footer>
        </div>
      </main>
    </div>
  )
}
