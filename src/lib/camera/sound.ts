// Feedback the athlete can use without looking away from the sights: a short spoken result after each shot, and, if
// wanted, a tone while aiming whose pitch rises towards the middle of the disc. What to say is worked out here without any
// browser code, so it can be tested.

import type { ShotFacts, Limits } from './coach'
import { limits, way } from './coach'
import type { Position } from '../types'

export type SoundMode = 'off' | 'shots' | 'aim'

/** A few words, the result first and at most one thing to fix. While the zero is being set, where it landed is unknown. */
export function spokenShot(f: ShotFacts, position: Position, zero: { settling: boolean; needed: number }): string {
  const l: Limits = limits(position)
  const fault = f.jump !== null && f.jump > l.jump && f.jump > 1.5 * (f.hold ?? 0) ? `jumped ${f.jumpWay || 'off'}`
    : f.hold !== null && f.hold > l.hold ? 'still moving'
    : f.follow !== null && f.follow > l.follow ? 'stay on it' : ''
  if (zero.settling) return [`${f.n} of ${zero.needed}`, fault].filter(Boolean).join(', ')
  return [f.hit ? 'Hit' : `Miss, ${way(f.dx, f.dy)}`, fault].filter(Boolean).join(', ')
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
  say(text: string): void
  /** Sets or silences the aim tone. It fades by itself if not set again, so a lost trainer does not leave it singing. */
  tone(hz: number | null): void
  close(): void
}

export function createSound(): Sound {
  let audio: AudioContext | null = null
  let oscillator: OscillatorNode | null = null
  let volume: GainNode | null = null
  const speech = () => (typeof window === 'undefined' ? undefined : window.speechSynthesis)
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
    say(text) {
      const s = speech()
      if (!s) return
      s.cancel()                        // only the latest is worth hearing
      const words = new SpeechSynthesisUtterance(text)
      words.rate = 1.1
      s.speak(words)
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
      speech()?.cancel()
      void audio?.close().catch(() => undefined)
      audio = null
      oscillator = null
      volume = null
    },
  }
}
