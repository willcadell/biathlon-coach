import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CAMERA_TARGETS, CameraSession, SET_AFTER, ZERO_SHOTS, cameraTargetOf } from '../lib/camera/session'
import { linkKinds, openLink, type CameraLink, type Command, type LinkKind, type LinkState } from '../lib/camera/link'
import { DISC_DIAMETER_MM, legStats, targetCentre } from '../lib/sensor'
import type { Position, SensorSession } from '../lib/types'
import { cleaned, facts, focusOf } from '../lib/camera/coach'
import { fireSmallConfetti } from './Confetti'
import { createSound, PEAL_MS, spokenShot, toneFor, type SoundMode } from '../lib/camera/sound'
import { CameraReview, LastTime, ShotBrowser } from './CameraCoach'
import { CameraView } from './CameraView'
import { DryfireIcon, TrashIcon } from './icons'
import { SensorReplay } from './SensorReplay'
import { RouteLegend, SensorRoute } from './SensorRoute'
import { SensorTargets } from './SensorTargets'
import type { SensorResult } from './SensorTrainer'

const BOUT = 5
const SOUND_KEY = 'camera-sound'
const SOUND_LABEL: Record<SoundMode, string> = { off: 'Silent', shots: 'Call shots', aim: 'Shots + aim tone' }
const savedSound = (): SoundMode => {
  const v = typeof localStorage === 'undefined' ? null : localStorage.getItem(SOUND_KEY)
  return v === 'off' || v === 'aim' ? v : 'shots'
}
const CONNECT_LABEL: Record<LinkKind, string> = { usb: 'Connect by USB', bluetooth: 'Connect by Bluetooth', native: 'Connect' }

/** The camera trainer on a dry-fire session. Shown wherever its board can be reached: the iPhone app, and browsers with
 *  Web Bluetooth or Web Serial. Finished sessions are kept the same way as the optical sensor trainer's. */
export function CameraTrainerCard({ position, history, onFinish, onOpenChange }: {
  position: Position
  history: SensorSession[]
  onFinish: (r: SensorResult) => void
  onOpenChange?: (open: boolean) => void
}) {
  const kinds = useMemo(() => linkKinds(), [])
  const [open, setOpen] = useState(false)
  useEffect(() => {
    onOpenChange?.(open)
    return () => onOpenChange?.(false)
  }, [open, onOpenChange])
  if (!kinds.length) return null
  return (
    <div className="card dryfire-violet">
      <div className="sensor-head">
        <DryfireIcon size={26} />
        <div>
          <h3 style={{ margin: 0 }}>Camera trainer</h3>
          <p className="meta" style={{ margin: 0 }}>Dry fire with the camera on your muzzle. It watches each shot and tells you what to work on.</p>
        </div>
        {!open && <button className="primary" onClick={() => setOpen(true)}>Open</button>}
      </div>
      {open && <CameraSessionView kinds={kinds} position={position} history={history} onClose={() => setOpen(false)} onFinish={onFinish} />}
    </div>
  )
}

type Phase = 'idle' | 'connecting' | 'running' | 'review'

export function CameraSessionView({ kinds, position: initialPosition, history, onClose, onFinish }: {
  kinds: LinkKind[]
  position: Position
  /** Earlier sessions, for carrying advice from one to the next. */
  history: SensorSession[]
  onClose: () => void
  onFinish: (r: SensorResult) => void
}) {
  const [position, setPosition] = useState<Position>(initialPosition)
  const [phase, setPhase] = useState<Phase>('idle')
  const [linkState, setLinkState] = useState<LinkState>('closed')
  const [error, setError] = useState('')
  const [, setFrame] = useState(0)
  const [routeBout, setRouteBout] = useState<number | null>(null)
  const [replaying, setReplaying] = useState(false)
  const [routes, setRoutes] = useState(false)
  const session = useRef(new CameraSession(initialPosition))
  const link = useRef<CameraLink | null>(null)
  const startedAt = useRef(0)                  // wall clock
  const origin = useRef(0)                     // the same moment on the page's steady clock
  const changed = useRef(false)
  const heard = useRef(false)
  const [silent, setSilent] = useState(false)
  const [viewing, setViewing] = useState(false)
  const [linkedBy, setLinkedBy] = useState<LinkKind | null>(null)
  const [soundMode, setSoundMode] = useState<SoundMode>(savedSound)
  const sound = useRef(createSound())
  const spoken = useRef(0)                      // shots already called out
  const quietUntil = useRef(0)                  // no tone over the spoken result
  const soundNow = useRef(soundMode)            // for the handler of arriving data, which outlives many redraws
  soundNow.current = soundMode
  const warned = useRef(false)                  // the camera-moved warning has been spoken
  const cleanAt = useRef(0)                     // the shot that completed the last clean, so no shot counts towards two

  const now = () => performance.now() - origin.current
  const s = session.current
  const running = phase === 'running'

  // Draw what has arrived at most 20 times a second.
  useEffect(() => {
    const id = window.setInterval(() => { if (changed.current) { changed.current = false; setFrame((f) => f + 1) } }, 50)
    return () => window.clearInterval(id)
  }, [])
  useEffect(() => () => { void link.current?.close(); sound.current.close() }, [])

  // The aim tone, only once there is a zero to measure from.
  const aiming = session.current.aim
  useEffect(() => {
    const cam = session.current
    if (phase !== 'running' || soundMode !== 'aim' || !aiming || cam.settling || cam.guide || performance.now() < quietUntil.current) { sound.current.tone(null); return }
    const from = Math.hypot(aiming.x - targetCentre(cameraTargetOf(aiming.x)).x, aiming.y)
    sound.current.tone(toneFor(from, DISC_DIAMETER_MM[cam.position] / 2))
  })

  // Eyes are on the sights, so say when the trainer drops out and when it is back.
  // Once connected, bring the targets to the top of the screen. The trainer is made a screen tall while running, so
  // there is always room below to scroll that far.
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (phase === 'running' || phase === 'review') top.current?.scrollIntoView({ block: 'start' })
  }, [phase])

  const dropped = useRef(false)
  useEffect(() => {
    if (phase !== 'running' || soundMode === 'off') return
    if (linkState === 'lost') { dropped.current = true; sound.current.say('Trainer lost') }
    else if (linkState === 'connected' && dropped.current) { dropped.current = false; sound.current.say('Trainer back') }
  }, [linkState, phase, soundMode])

  // Connected is not the same as talking: if nothing at all has arrived, say so rather than wait for ever.
  useEffect(() => {
    if (!running) return
    const id = window.setTimeout(() => setSilent(!heard.current), 10_000)
    return () => window.clearTimeout(id)
  }, [running])

  // Keep the screen on while shooting: the phone is the only thing to look at.
  useEffect(() => {
    if (!running) return
    const nav = navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }
    let lock: { release(): Promise<void> } | null = null
    const hold = () => { if (document.visibilityState === 'visible') nav.wakeLock?.request('screen').then((l) => { lock = l }).catch(() => undefined) }
    hold()
    document.addEventListener('visibilitychange', hold)
    return () => { document.removeEventListener('visibilitychange', hold); void lock?.release().catch(() => undefined) }
  }, [running])

  const send = useCallback((command: Command) => {
    link.current?.send(command).catch((e: Error) => { session.current.note = `Could not reach the trainer: ${e.message}`; changed.current = true })
  }, [])

  // The board only sends pictures while it keeps being asked, and only down the cable.
  const watching = running && viewing && linkedBy === 'usb'
  useEffect(() => {
    if (!watching) return
    send('v')
    const id = window.setInterval(() => { send('v'); changed.current = true }, 3000)
    return () => window.clearInterval(id)
  }, [watching, send])

  const saveLog = () => {
    const url = URL.createObjectURL(new Blob([session.current.log.join('\n') + '\n'], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `trainer-log-${new Date(startedAt.current).toISOString().slice(0, 19).replace(/:/g, '-')}.txt`
    a.click()
    URL.revokeObjectURL(url)
  }

  const taking = running && s.guide !== null
  useEffect(() => {
    if (!taking) return
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || (e.target as HTMLElement).closest('input, textarea, select')) return
      e.preventDefault()
      if (!e.repeat) send('c')
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [taking, send])

  /** Call a shot as it arrives: from the data itself, so nothing about drawing the screen can hold it back. A moment's
   *  wait lets the path that shows any jump come too. */
  function announce() {
    const cam = session.current
    const n = cam.marks.length
    if (n <= spoken.current) return
    spoken.current = n
    window.setTimeout(() => {
      const shots = cam.shots()
      const shot = shots[n - 1]
      if (!shot || cam !== session.current) return
      // The same burst as a clean bout on the range. Not before the zero is set, nor if the camera is creeping.
      const clean = !cam.settling && !cam.creep && n - cleanAt.current >= BOUT && cleaned(shots.slice(0, n))
      if (clean) {
        cleanAt.current = n
        fireSmallConfetti('dryfire')
      }
      if (soundNow.current === 'off') return
      const call = spokenShot(facts(shot), cam.position, { settling: cam.settling, needed: SET_AFTER[cam.position] })
      let words = call.words
      const way = cam.creep
      if ((way || cam.moved) && !warned.current) {
        warned.current = true
        words = [words, way ? `Check the camera case, shots are creeping ${way}` : 'Check the camera, it may have moved'].filter(Boolean).join('. ')
      }
      const bells = clean ? PEAL_MS : call.ding ? 500 : 0   // the bells first, then anything to say
      quietUntil.current = performance.now() + bells + 1500
      sound.current.tone(null)
      if (clean) sound.current.peal()
      else if (call.ding) sound.current.ding()
      sound.current.say(words, bells)
    }, 150)
  }

  function chooseSound(mode: SoundMode) {
    setSoundMode(mode)
    localStorage.setItem(SOUND_KEY, mode)
    sound.current.unlock()
    if (mode === 'off') sound.current.tone(null)
    else {
      sound.current.ding()                  // so the athlete knows what a hit sounds like
      sound.current.say(mode === 'aim' ? 'Shots and aim tone' : 'Speaking shots', 500)
    }
  }

  async function start(kind: LinkKind) {
    if (soundMode !== 'off') sound.current.unlock()     // inside the click, or the browser stays silent
    spoken.current = 0
    warned.current = false
    cleanAt.current = 0
    setError('')
    setPhase('connecting')
    session.current = new CameraSession(position)
    origin.current = performance.now()
    startedAt.current = Date.now()
    setRouteBout(null)
    setReplaying(false)
    setRoutes(false)
    heard.current = false
    setSilent(false)
    setLinkedBy(kind)
    const opened = openLink(kind, {
      text: (chunk) => { heard.current = true; setSilent(false); session.current.receive(chunk, now()); announce(); changed.current = true },
      state: (state, message) => {
        if (state !== 'connected') session.current.reset()
        session.current.log.push(`${Math.round(now())} link ${state}${message ? `: ${message}` : ''}`)
        changed.current = true
        setLinkState(state)
        if (message) setError(message)
        else if (state === 'connected') setError('')
      },
    })
    link.current = opened
    try {
      await opened.connect()
      setPhase('running')
    } catch (e) {
      await opened.close()
      setPhase('idle')
      if ((e as Error).name !== 'NotFoundError') setError((e as Error).message)     // NotFoundError: the chooser was closed
    }
  }

  /** Hands a session's shots to the workout, if there is enough to keep. */
  function record(cam: CameraSession): boolean {
    const shots = cam.shots()
    // Too few to zero from: where they landed is unknown, so there is nothing true to keep.
    if (!shots.length || cam.zeroing) return false
    const minutes = Math.max(1, Math.round((Date.now() - startedAt.current) / 60000))
    onFinish({
      minutes, shots: shots.length, hits: cam.hits,
      line: cam.creep ? `Camera trainer: ${shots.length} shots (${cam.position}). The camera crept ${cam.creep} during the string, so hits are not counted.`
        : cam.absolute ? `Camera trainer: ${cam.hits} of ${shots.length} shots hit (${cam.position}).`
        : `Camera trainer: ${cam.hits} of ${shots.length} shots grouped on the disc, zeroed from the shots (${cam.position}).`,
      session: { startedAt: new Date(startedAt.current).toISOString(), position: cam.position, minutes, shots },
    })
    return true
  }

  async function finish() {
    const cam = session.current
    const count = cam.marks.length
    await link.current?.close()
    if (!count) { setPhase('idle'); return }        // nothing shot: stay open, ready to connect again
    setPhase('review')
    if (!record(cam)) cam.note = `Not saved: without a calibration it takes ${ZERO_SHOTS} shots to zero, and there ${count === 1 ? 'was 1' : `were ${count}`}.`
  }

  /** A new session on the same connection: keeps what was shot, and takes a fresh zero. For after the camera has been
   *  bumped or tightened, or just to start a clean string. */
  function startAgain() {
    const cam = session.current
    const count = cam.marks.length
    const kept = record(cam)
    session.current = new CameraSession(cam.position)
    session.current.note = kept ? `Saved ${count} shots and started a new session. If the camera has moved, calibrate before you shoot.` : `Started again. ${count} shots were too few to keep.`
    spoken.current = 0
    warned.current = false
    cleanAt.current = 0
    origin.current = performance.now()
    startedAt.current = Date.now()
    setRouteBout(null)
    setReplaying(false)
    setRoutes(false)
    send('n')                                        // the trainer forgets the old shots and says where things stand
    changed.current = true
    top.current?.scrollIntoView({ block: 'start' })
  }

  const shots = s.marks
  const saved = shots.length ? s.shots() : []
  const zeroing = shots.length > 0 && s.settling
  const creep = running || phase === 'review' ? s.creep : null
  // Where shots and aim sit can be shown once the zero is set; on finishing, the best guess from five will do.
  const placed = phase === 'review' ? !s.zeroing : !s.settling
  // During shooting the advice is about the last ten, so it follows what you are doing now.
  const focus = running && placed ? focusOf(saved.slice(-10), s.position) : null
  const bouts = Math.ceil(shots.length / BOUT)
  const routeShown = Math.max(0, Math.min(routeBout ?? bouts - 1, bouts - 1))
  const inBout = shots.slice(routeShown * BOUT, (routeShown + 1) * BOUT)
  const boutRows = () => s.track.filter((q) => q[3] >= routeShown * BOUT && q[3] < (routeShown + 1) * BOUT)
  const endT = inBout.length ? inBout[inBout.length - 1].t : 0

  return (
    <div ref={top} style={{ marginTop: 12, minHeight: running ? '100vh' : undefined }}>
      {error && <div className="notice error" style={{ marginBottom: 10 }}>{error}</div>}
      <div className="sensor-controls">
        <div className="seg" role="group" aria-label="Position">
          {(['prone', 'standing'] as Position[]).map((p) => (
            <button key={p} aria-pressed={position === p} disabled={running || phase === 'connecting'} onClick={() => setPosition(p)}>{p === 'prone' ? 'Prone' : 'Standing'}</button>
          ))}
        </div>
        {(phase === 'idle' || phase === 'review') && kinds.map((k, i) => (
          <button key={k} className={i === 0 ? 'primary' : 'secondary'} onClick={() => void start(k)}>{phase !== 'review' ? CONNECT_LABEL[k] : kinds.length === 1 ? 'Start another' : `New session by ${k === 'usb' ? 'USB' : 'Bluetooth'}`}</button>
        ))}
        {phase === 'connecting' && <button className="primary" disabled>Connecting…</button>}
        {running && !shots.length && <button className="secondary" onClick={() => send('z')}>Calibrate</button>}
        {running && !shots.length && <button className="secondary" onClick={() => send('q')}>Quick zero</button>}
        {running && shots.length > 0 && <button className="secondary" onClick={startAgain}>Start again</button>}
        {running && <button className="secondary" onClick={() => void finish()}>Finish</button>}
        {(phase === 'idle' || phase === 'review') && (
          <button className="secondary danger sensor-cancel" aria-label="Cancel" title="Cancel" onClick={onClose}><TrashIcon /></button>
        )}
      </div>

      {running && <SensorTargets position={s.position} aim={s.calibrated ? s.aim : null} trace={s.calibrated ? s.trace(now()) : []} shots={shots} guide={s.guide} rough={s.settling} />}
      {running && s.calibrated && s.settling && (
        <p className="meta" style={{ margin: '6px 0 10px' }}>Rough until the zero is set ({shots.length} of {SET_AFTER[s.position]}): everything may shift a little, and grey shots are not yet hits or misses.</p>
      )}
      {(running || phase === 'idle') && (
        <div className="seg" role="group" aria-label="Sound" style={{ marginBottom: 10 }}>
          {(Object.keys(SOUND_LABEL) as SoundMode[]).map((m) => <button key={m} aria-pressed={soundMode === m} onClick={() => chooseSound(m)}>{SOUND_LABEL[m]}</button>)}
        </div>
      )}

      {running && linkState === 'lost' && (
        <div className="notice" style={{ marginBottom: 10 }}>
          Lost the trainer for a moment. Reconnecting by itself…{linkedBy === 'usb' ? ' Check the cable if this stays.' : ' Bring this screen closer to it.'}
        </div>
      )}
      {running && silent && (
        <div className="notice error" style={{ marginBottom: 10 }}>
          Connected, but the trainer has said nothing. Press Finish, unplug the trainer and plug it back in, wait 15 seconds, then connect again.
        </div>
      )}
      {running && !silent && !s.calibrated && !s.guide && <p className="meta">Connected. Waiting for the camera…</p>}
      {running && !s.inView && linkState !== 'lost' && (
        <div className="notice" style={{ marginBottom: 10 }}>
          Off the sheet. Bring the rifle back and it carries on{s.brightness !== null && s.brightness < 50 ? `; if it does not, add light (brightness ${s.brightness} of 255)` : ''}.
          {!shots.length && (
            <>
              {' '}If your sights are already on Charlie, centre the view: a dry shot cannot count until the camera sees the sheet.
              <div className="sensor-controls" style={{ marginTop: 8 }}>
                <button className="secondary" onClick={() => send('m')}>Centre the view on the sheet</button>
              </div>
            </>
          )}
        </div>
      )}

      {running && s.calibrated && !s.absolute && s.settling && (
        <div className="sensor-guide">
          <div className="sg-step">No calibration needed</div>
          <div className="sg-title">Just shoot: one at each disc, Alpha to Echo or Echo to Alpha</div>
          <p className="meta">{shots.length} of {SET_AFTER[s.position]} to set the zero. It is taken from your shots, then left alone, so a result never changes.</p>
        </div>
      )}

      {running && s.moved && !creep && (
        <div className="notice" style={{ marginBottom: 10 }}>
          Your last five shots no longer fit the zero. Check the camera case is tight on the muzzle, then press Start again and recalibrate.
        </div>
      )}
      {creep && (
        <div className="notice error" style={{ marginBottom: 10 }}>
          <strong>Check the camera case.</strong> Your shots crept steadily {creep}, which usually means it is tipping on the muzzle.
          {running ? ' Tighten or shim it, check the sheet has not slipped, then press Start again, and centre the view before you shoot.'
            : ' Tighten or shim it and check the sheet has not slipped before the next string. Do not trust the hits or the group below.'}
        </div>
      )}

      {running && s.absolute && !shots.length && s.aim && (Math.abs(s.aim.x) > 90 || Math.abs(s.aim.y) > 50) && (
        <div className="notice" style={{ marginBottom: 10 }}>
          The aim is far off the targets. If your sights are on the sheet, calibrate again.
        </div>
      )}

      {running && s.guide && (
        <div className="sensor-guide">
          <div className="sg-step">Calibration</div>
          <div className="sg-title">Aim at {CAMERA_TARGETS[s.guide.current]} through your sights, then dry fire</div>
          <button className="primary" onClick={() => send('c')}>Or take it now (Space)</button>
        </div>
      )}

      {(phase === 'idle' || phase === 'connecting') && <LastTime history={history} position={position} />}

      {running && s.calibrated && shots.length > 0 && <ShotBrowser shots={saved} position={s.position} zeroing={zeroing} />}
      {running && focus && (
        <div className="cam-focus">
          <div className="sg-step">{focus.title}</div>
          <p style={{ margin: 0 }}>{focus.next}</p>
        </div>
      )}

      {running && linkedBy === 'usb' && (
        <>
          <button className="link cam-link" aria-expanded={viewing} onClick={() => setViewing(!viewing)}>{viewing ? 'Hide the camera view' : 'Show what the camera sees'}</button>
          {viewing && (
            <>
              <CameraView frame={s.view} position={s.position} shift={s.settling ? null : s.offset} stale={!!s.view && now() - s.view.t > 5000} brightness={s.brightness} />
              {!shots.length && !s.guide && (
                <div className="sensor-controls" style={{ marginBottom: 8 }}>
                  <button className="secondary" onClick={() => send('m')}>Centre the view on the sheet</button>
                  <span className="meta">Aim at Charlie through your sights and hold still for a few seconds.</span>
                </div>
              )}
              {!s.view && <p className="meta">No picture after a few seconds? The board needs the newer script: open nicla_ble_shot.py in OpenMV IDE and choose Tools, then Save open script to OpenMV Cam.</p>}
            </>
          )}
        </>
      )}

      {(running || phase === 'review') && s.log.length > 0 && <button className="link cam-link cam-log" onClick={saveLog}>Download the trainer's log</button>}
      {(running || phase === 'review') && s.note && <p className="meta" style={{ marginTop: 6 }}>{s.note}</p>}

      {(running || phase === 'review') && shots.length > 0 && placed && (
        <div style={{ marginTop: 8 }}>
          {Array.from({ length: bouts }, (_, b) => {
            const bout = shots.slice(b * BOUT, (b + 1) * BOUT)
            return (
              <div key={b} className="sensor-bout">
                <span className="meta">Bout {b + 1}</span>
                {bout.map((m) => <span key={m.n} className={`sensor-chip ${m.hit ? 'hit' : 'miss'}`}>{CAMERA_TARGETS[cameraTargetOf(m.x)][0]}{m.hit ? ' ✓' : ''}</span>)}
                <span className="meta">{bout.filter((m) => m.hit).length} of {bout.length}</span>
              </div>
            )
          })}
        </div>
      )}

      {phase === 'review' && placed && <CameraReview shots={saved} position={s.position} history={history} startedAt={new Date(startedAt.current).toISOString()} />}

      {(running || phase === 'review') && shots.length > 0 && placed && (
        <div>
          <div className="sensor-route-head">
            <button className="link" aria-expanded={routes} onClick={() => setRoutes(!routes)}>{routes ? 'Hide routes' : 'Routes between targets'}</button>
            {routes && running && <button className="secondary" onClick={() => setReplaying(!replaying)}>{replaying ? 'Live route' : 'Replay'}</button>}
            {routes && bouts > 1 && (
              <div className="seg" role="group" aria-label="Bout">
                {Array.from({ length: bouts }, (_, b) => <button key={b} aria-pressed={routeShown === b} onClick={() => setRouteBout(b)}>{b + 1}</button>)}
              </div>
            )}
          </div>
          {routes && (replaying || phase === 'review' ? (
            <SensorReplay key={`${routeShown}|${endT}`} position={s.position} rows={boutRows().filter((q) => q[0] <= endT + 500)} shots={inBout} bout={routeShown} />
          ) : (
            <>
              <SensorRoute position={s.position} legs={legStats(boutRows())} shots={inBout} bout={routeShown} />
              <RouteLegend legs={legStats(boutRows())} />
            </>
          ))}
        </div>
      )}
    </div>
  )
}
