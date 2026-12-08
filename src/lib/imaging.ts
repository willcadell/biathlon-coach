import type { Bull, ImagePoint } from './types'
import { locateBlack } from './blackLocator'
import { locateHoles } from './holeLocator'
import { fromCropFraction, type CropRect } from './geometry'

/** Longest edge kept on disk, so a season of targets does not fill the phone. */
const STORE_MAX_EDGE = 1400
const THUMB_EDGE = 320
/** Longest edge for a club logo — branding, not evidence, so a modest size
 *  keeps every club's roster screen light regardless of what got uploaded. */
const LOGO_EDGE = 480
/** Longest edge for the deterministic black-locator: no benefit to full
 *  resolution since it works from raw pixel thresholds, not fine detail. */
const LOCATE_MAX_EDGE = 640
/** Longest edge for the deterministic hole-locator — holes are much smaller
 *  features than the bull, so this needs real detail behind it. */
const HOLES_MAX_EDGE = 1400

async function draw(file: Blob, maxEdge: number, quality: number, square = false): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
  const w = Math.round(bitmap.width * scale)
  const h = Math.round(bitmap.height * scale)

  const side = square ? Math.min(w, h) : 0
  const canvas = document.createElement('canvas')
  canvas.width = square ? side : w
  canvas.height = square ? side : h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  if (square) ctx.drawImage(bitmap, (w - side) / -2, (h - side) / -2, w, h)
  else ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not encode image'))),
      'image/jpeg',
      quality,
    )
  })
}

export const forStorage = (file: Blob) => draw(file, STORE_MAX_EDGE, 0.82)

/** Width divided by height. Everything downstream measures in width units. */
export async function aspectOf(file: Blob): Promise<number> {
  const bitmap = await createImageBitmap(file)
  const aspect = bitmap.width / bitmap.height
  bitmap.close()
  return aspect > 0 ? aspect : 1
}
export const forThumb = (file: Blob) => draw(file, THUMB_EDGE, 0.7, true)
export const forLogo = (file: Blob) => draw(file, LOGO_EDGE, 0.85, true)

/**
 * Find the black aiming mark with classical image processing — see blackLocator.ts.
 * Returns null when nothing on the sheet looks like a solid aiming mark, so
 * the caller can fall back to a manual placeholder.
 */
export async function locateBlackInBlob(file: Blob): Promise<Bull | null> {
  const working = await draw(file, LOCATE_MAX_EDGE, 0.85)
  const bitmap = await createImageBitmap(working)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()

  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const result = locateBlack({ width, height, data })
  if (!result) return null

  return {
    id: 'bull-1',
    // Width-fraction units throughout this app: dividing by the working
    // canvas's own width is equivalent to dividing by the original image's,
    // since draw() only ever scales both dimensions together.
    centre: { x: result.cx / width, y: result.cy / width },
    semiMajor: result.semiMajor / width,
    semiMinor: result.semiMinor / width,
    rotationDeg: result.rotationDeg,
    holes: [],
  }
}

/**
 * Find bullet holes with classical image processing — see holeLocator.ts. The
 * fallback for when the trained model cannot be used.
 *
 * Crops the ORIGINAL full-resolution photo tight around the aiming mark so
 * holes get real pixels behind them, then reports each candidate back in the
 * full image's own width-fraction coordinates.
 */
export async function locateHolesInBlob(
  file: Blob,
  rect: CropRect,
  bull: Pick<Bull, 'centre' | 'semiMajor' | 'semiMinor' | 'rotationDeg'>,
  aimingMarkMm: number,
  bulletDiameterMm: number,
  /** Each printed ring's radius as a fraction of the black's own radius —
   *  lets the hole-locator recognise and exclude a printed ring-value
   *  digit rather than mistake it for a hole. */
  ringRadiiFrac: number[] = [],
): Promise<{ holes: ImagePoint[]; ambiguous: boolean[] }> {
  const bitmap = await createImageBitmap(file)
  const w = bitmap.width
  const sx = Math.round(rect.x0 * w)
  const sy = Math.round(rect.y0 * w)
  const sw = Math.max(1, Math.round((rect.x1 - rect.x0) * w))
  const sh = Math.max(1, Math.round((rect.y1 - rect.y0) * w))
  const scale = Math.min(1, HOLES_MAX_EDGE / Math.max(sw, sh))
  const dw = Math.max(1, Math.round(sw * scale))
  const dh = Math.max(1, Math.round(sh * scale))

  const canvas = document.createElement('canvas')
  canvas.width = dw
  canvas.height = dh
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, dw, dh)
  bitmap.close()

  const { data } = ctx.getImageData(0, 0, dw, dh)

  // Width-fraction lengths/positions to the crop's own resized pixel space:
  // one width-fraction unit is dw / (rect.x1 - rect.x0) pixels here, the
  // same conversion factor on both axes (draw() never stretches one axis
  // relative to the other).
  const pxPerUnit = dw / (rect.x1 - rect.x0)
  const bullPx = {
    cx: (bull.centre.x - rect.x0) * pxPerUnit,
    cy: (bull.centre.y - rect.y0) * pxPerUnit,
    semiMajor: bull.semiMajor * pxPerUnit,
    semiMinor: bull.semiMinor * pxPerUnit,
    rotationDeg: bull.rotationDeg,
  }
  const expectedHoleRadiusPx = (bulletDiameterMm / 2) * (bullPx.semiMajor / (aimingMarkMm / 2))

  const candidates = locateHoles({ width: dw, height: dh, data }, bullPx, expectedHoleRadiusPx, ringRadiiFrac)
  return {
    holes: candidates.map((c) => fromCropFraction(rect, c.cx / dw, c.cy / dh)),
    ambiguous: candidates.map((c) => c.ambiguous),
  }
}
