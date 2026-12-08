import { DEFAULT_SETTINGS, faceById, type Settings } from './types'

const KEY = 'biathlon-coach:settings'

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...DEFAULT_SETTINGS }
    // Shots used to be readable with the athlete's own Anthropic key. Take any saved key off the device.
    const { apiKey, model, ...stored } = JSON.parse(raw) as Partial<Settings> & { apiKey?: string; model?: string }
    const merged: Settings = { ...DEFAULT_SETTINGS, ...stored }
    // Whoever had a key was having their shots read for them, so carry that on with the on-device detector.
    if (apiKey) merged.localHoleDetection = true
    const hadKeySettings = apiKey !== undefined || model !== undefined
    // Settings saved before target faces existed carry an aiming-mark size
    // that belongs to no face. Trust the face rather than the stale number,
    // because a wrong ruler silently corrupts every measurement.
    if (stored.targetFaceId === undefined) {
      merged.aimingMarkMm = faceById(merged.targetFaceId).blackMm
    }
    if (hadKeySettings) saveSettings(merged)
    return merged
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {
    // A full or locked store is not worth crashing the app over.
  }
}
