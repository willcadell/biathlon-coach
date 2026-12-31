// Feedback the athlete can use without looking away from the sights: a cowbell ding for a hit or a spoken "miss" after
// each shot, and, if wanted, a tone while aiming whose pitch rises towards the middle of the disc. What to say is worked out here without any
// browser code, so it can be tested.

import type { ShotFacts, Limits } from './coach'
import { limits, way } from './coach'
import type { Position } from '../types'

export type SoundMode = 'off' | 'shots' | 'aim'

/** What a shot sounds like: the bell for a hit, and a few words with at most one thing to fix. A miss is said, with the
 *  way it went. While the zero is being set, where it landed is unknown, so there is only the count. */
export function spokenShot(f: ShotFacts, position: Position, zero: { settling: boolean; needed: number }): { ding: boolean; words: string } {
  const l: Limits = limits(position)
  const fault = f.jump !== null && f.jump > l.jump && f.jump > 1.5 * (f.hold ?? 0) ? `jumped ${f.jumpWay || 'off'}`
    : f.hold !== null && f.hold > l.hold ? 'still moving'
    : f.follow !== null && f.follow > l.follow ? 'stay on it' : ''
  const result = zero.settling ? `${f.n} of ${zero.needed}` : f.hit ? '' : `Miss, ${way(f.dx, f.dy)}`
  return { ding: !zero.settling && f.hit, words: [result, fault].filter(Boolean).join(', ') }
}

// What makes a struck bell sound like metal, not a tone: overtones that are not whole multiples of the lowest, the high
// ones dying first, two nearly equal ones that beat against each other, and the knock of the clapper.
// [times the lowest, loudness, seconds to fade]
const BELL_HZ = 560
const PARTIALS = [[1, 0.3, 0.55], [1.008, 0.16, 0.5], [1.47, 0.24, 0.42], [2.09, 0.16, 0.34], [2.56, 0.13, 0.28], [3.42, 0.08, 0.2], [4.78, 0.05, 0.13], [6.35, 0.035, 0.08]]

/** A cowbell, as spectators ring for a clean shot. Lasts about half a second. */
export function ringBell(audio: BaseAudioContext, at = audio.currentTime, force = 1): void {
  const out = audio.createGain()
  out.gain.value = 0.6 * force
  out.connect(audio.destination)
  for (const [ratio, level, length] of PARTIALS) {
    const osc = audio.createOscillator()
    const gain = audio.createGain()
    osc.frequency.value = BELL_HZ * ratio
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(level, at + 0.002)
    gain.gain.exponentialRampToValueAtTime(0.001, at + length)
    osc.connect(gain).connect(out)
    osc.start(at)
    osc.stop(at + length)
  }
  // The clapper: a few thousandths of a second of noise.
  const knock = audio.createBuffer(1, Math.ceil(audio.sampleRate * 0.014), audio.sampleRate)
  const samples = knock.getChannelData(0)
  for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 2
  const source = audio.createBufferSource()
  const band = audio.createBiquadFilter()
  const hit = audio.createGain()
  source.buffer = knock
  band.type = 'bandpass'
  band.frequency.value = 2800
  band.Q.value = 0.9
  hit.gain.value = 0.9
  source.connect(band).connect(hit).connect(out)
  source.start(at)
}

/** How long a peal takes, ms: anything to be said afterwards waits this long. */
export const PEAL_MS = 1100

/** For a clean: the same bell as a hit, rung quickly several times over, and kept short. A hand does not strike twice
 *  quite alike, so the force and the timing vary a little; the tone does not. */
export function ringPeal(audio: BaseAudioContext, at = audio.currentTime): void {
  for (const [after, force] of [[0, 1], [0.11, 0.75], [0.225, 0.9], [0.33, 0.72], [0.445, 0.88], [0.555, 1]]) ringBell(audio, at + after, force)
}

/** The aim tone's pitch in hertz for an aim this far from the middle of its disc (both in the same units), or null for
 *  silence. An octave and a half between three radii out and dead centre, and a step up on crossing onto the disc. */
export function toneFor(distance: number, radius: number): number | null {
  if (!(radius > 0) || distance > radius * 3) return null
  const near = 1 - distance / (radius * 3)
  return Math.round(300 * 2 ** near * (distance <= radius ? 1.33 : 1))
}

export interface Sound {
  /** Browsers only let a page make noise after a click, so this is called from one. */
  unlock(): void
  /** Speaks, after a wait if asked, dropping whatever was still being said. Empty text just hushes. */
  say(text: string, afterMs?: number): void
  ding(): void
  peal(): void
  /** Sets or silences the aim tone. It fades by itself if not set again, so a lost trainer does not leave it singing. */
  tone(hz: number | null): void
  close(): void
}

export function createSound(): Sound {
  let audio: AudioContext | null = null
  let oscillator: OscillatorNode | null = null
  let volume: GainNode | null = null
  const speech = () => (typeof window === 'undefined' ? undefined : window.speechSynthesis)
  let waiting: ReturnType<typeof setTimeout> | undefined
  return {
    unlock() {
      if (!audio && typeof AudioContext !== 'undefined') {
        audio = new AudioContext()
        volume = audio.createGain()
        volume.gain.value = 0
        oscillator = audio.createOscillator()
        oscillator.connect(volume).connect(audio.destination)
        oscillator.start()
      }
      void audio?.resume()
      speech()?.speak(new SpeechSynthesisUtterance(''))
    },
    say(text, afterMs = 0) {
      const s = speech()
      if (!s) return
      clearTimeout(waiting)
      s.cancel()                        // only the latest is worth hearing
      if (!text) return
      const words = new SpeechSynthesisUtterance(text)
      words.rate = 1.1
      if (afterMs) waiting = setTimeout(() => s.speak(words), afterMs)
      else s.speak(words)
    },
    ding() {
      if (audio) ringBell(audio)
    },
    peal() {
      if (audio) ringPeal(audio)
    },
    tone(hz) {
      if (!audio || !oscillator || !volume) return
      const now = audio.currentTime
      volume.gain.cancelScheduledValues(now)
      volume.gain.setTargetAtTime(hz === null ? 0 : 0.06, now, 0.03)
      if (hz === null) return
      oscillator.frequency.setTargetAtTime(hz, now, 0.03)
      volume.gain.setTargetAtTime(0, now + 0.4, 0.05)
    },
    close() {
      clearTimeout(waiting)
      speech()?.cancel()
      void audio?.close().catch(() => undefined)
      audio = null
      oscillator = null
      volume = null
    },
  }
}
