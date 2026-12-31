// What the camera sees: the board's picture of the sheet, the dots it found in it, and where the discs and the sights
// fall in that picture. The sheet's own dimensions (make_target.py, the board script) are in millimetres on the paper,
// +y down, origin at Charlie. No browser code here, so it can be tested.

export interface Spot { x: number; y: number }

export interface CameraFrame {
  /** JPEG, base64, 320 by 240. */
  jpeg: string
  /** Where the board's calibration says the sights sit in the picture, pixels; null while calibrating. */
  sights: Spot | null
  /** True if all five big dots were found; then dots are in LAYOUT order, otherwise they are just dark spots. */
  found: boolean
  dots: Spot[]
  /** When it arrived, ms on the session's clock. */
  t: number
}

export const PICTURE = { width: 320, height: 240 }
/** The five big dots the camera measures the sheet by, in the board's order: top left, top middle-left, top right, bottom left, bottom right. */
export const LAYOUT: Spot[] = [{ x: -110, y: -66 }, { x: -55, y: -66 }, { x: 110, y: -66 }, { x: -110, y: 66 }, { x: 110, y: 66 }]
export const DOT_MM = 40
/** Between disc centres on the paper (sheet made for 4.66 m), and the 45 mm and 115 mm discs at that distance. */
export const DISC_PAPER_MM = 23.3
export const DISC_WIDTH_PAPER_MM = { prone: 4.2, standing: 10.7 }

/** "v,sx,sy,found,x,y,...;base64", positions in tenths of a pixel. Null if it is not all there. */
export function parseFrame(text: string, t: number): CameraFrame | null {
  const semi = text.indexOf(';')
  if (semi < 0) return null
  const n = text.slice(2, semi).split(',').map(Number)
  if (n.length < 3 || n.length % 2 !== 1 || !n.every(Number.isFinite)) return null
  const jpeg = text.slice(semi + 1).trim()
  if (!/^[A-Za-z0-9+/]+=*$/.test(jpeg)) return null
  const dots: Spot[] = []
  for (let i = 3; i + 1 < n.length; i += 2) dots.push({ x: n[i] / 10, y: n[i + 1] / 10 })
  return { jpeg, sights: n[0] < 0 ? null : { x: n[0] / 10, y: n[1] / 10 }, found: n[2] === 1 && dots.length === LAYOUT.length, dots, t }
}

/** Where paper millimetres fall in the picture: the shift, turn and size that best carry the printed dots onto the found ones. */
export function sheetToPicture(dots: Spot[]): { at: (p: Spot) => Spot; turnBy: (p: Spot) => Spot; scale: number } | null {
  if (dots.length !== LAYOUT.length) return null
  const mean = (ps: Spot[]) => ({ x: ps.reduce((s, p) => s + p.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.y, 0) / ps.length })
  const paper = mean(LAYOUT), seen = mean(dots)
  let re = 0, im = 0, size = 0
  LAYOUT.forEach((m, i) => {
    const a = m.x - paper.x, b = m.y - paper.y, c = dots[i].x - seen.x, d = dots[i].y - seen.y
    re += a * c + b * d
    im += a * d - b * c
    size += a * a + b * b
  })
  re /= size
  im /= size
  const turnBy = (p: Spot) => ({ x: re * p.x - im * p.y, y: im * p.x + re * p.y })
  const at = (p: Spot) => {
    const q = turnBy({ x: p.x - paper.x, y: p.y - paper.y })
    return { x: q.x + seen.x, y: q.y + seen.y }
  }
  return { at, turnBy, scale: Math.hypot(re, im) }
}

/** How many quarter turns clockwise the sheet appears in the picture, 0 to 3: the board sits sideways in its case. The
 *  view is turned back by this much, and no further, so a tilted rifle still shows as a tilted sheet. */
export function quarterTurn(dots: Spot[]): number | null {
  const sheet = sheetToPicture(dots)
  if (!sheet) return null
  const right = sheet.turnBy({ x: 1, y: 0 })
  return (Math.round(Math.atan2(right.y, right.x) / (Math.PI / 2)) + 4) % 4
}
