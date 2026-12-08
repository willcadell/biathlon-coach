import type { Detection, Settings } from './types'
import { faceById } from './types'
import { locateBlackInBlob, locateHolesInBlob } from './imaging'
import { outerRingCrop } from './geometry'
import { ringRadii } from './scoring'

/**
 * Find the holes on a photographed target. Everything runs on this device: the trained model first, and the classic
 * detector if the model has not been trained on this face or cannot run. The athlete checks every marker before a
 * bout is scored, so both report what they are unsure about rather than presenting a guess as settled.
 */
export async function detectShots(
  file: Blob,
  settings: Settings,
  /** Image width divided by height. */
  aspect: number,
  /** How many shots this bout is expected to have — 5 normally, 10 for a precision test. */
  expectedShots: number,
): Promise<Detection> {
  if (settings.localDetector !== 'classic') {
    try {
      // Loaded on demand: the runtime is a 14 MB download that most of the app never needs.
      const { detectWithModel } = await import('./holeModel')
      const found = await detectWithModel(file, settings.targetFaceId, expectedShots)
      if (found) return found
    } catch (error) {
      // No model (first use with no signal), no WebAssembly, an unreadable file: the classic detector still works.
      console.warn('The trained model could not run; using the classic detector.', error)
    }
  }
  return detectShotsClassic(file, settings, aspect)
}

/** The classic detector, deliberately conservative — see holeLocator.ts. */
async function detectShotsClassic(file: Blob, settings: Settings, aspect: number): Promise<Detection> {
  const face = faceById(settings.targetFaceId)
  const located = await locateBlackInBlob(file)
  if (!located) {
    return { bulls: [], notes: 'No aiming mark found automatically. Place the ring and tap in your shots.', confidence: 0 }
  }

  const crop = outerRingCrop(located, face, aspect)
  const ringRadiiFrac = ringRadii(face).map((r) => r / (face.blackMm / 2))
  const { holes, ambiguous } = await locateHolesInBlob(
    file, crop, located, settings.aimingMarkMm, settings.bulletDiameterMm, ringRadiiFrac,
  )
  const ambiguousCount = ambiguous.filter(Boolean).length

  return {
    bulls: [{ ...located, holes }],
    notes:
      'Check every marker: a merged group is flagged, not split, and a real hole can still be missed.' +
      (ambiguousCount > 0 ? ` ${ambiguousCount} marker${ambiguousCount === 1 ? '' : 's'} may cover more than one shot.` : ''),
    confidence: ambiguousCount > 0 ? 0.4 : 0.6,
  }
}
