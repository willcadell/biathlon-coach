import { useState } from 'react'
import { DISC_PAPER_MM, DISC_WIDTH_PAPER_MM, DOT_MM, PICTURE, quarterTurn, sheetToPicture, type CameraFrame } from '../lib/camera/view'
import type { Position } from '../lib/types'

/** The sheet as the camera has it: its picture, with the dots it measures by ringed, the discs where they work out to
 *  be, and where the trainer takes your sights to point. */
export function CameraView({ frame, position, shift, stale, brightness }: {
  frame: CameraFrame | null
  position: Position
  /** What the zero adds to the board's own, 5 mm units, +y up; null while there is not enough to say. */
  shift: { dx: number; dy: number } | null
  stale: boolean
  brightness: number | null
}) {
  // Which way up the sheet was when last found, so the view does not spin when the sheet is lost.
  const [turn, setTurn] = useState(0)
  const seen = frame?.found ? quarterTurn(frame.dots) : null
  if (seen !== null && seen !== turn) setTurn(seen)
  if (!frame) return <p className="meta">Waiting for a picture…</p>
  const sideways = turn % 2 === 1
  const width = sideways ? PICTURE.height : PICTURE.width, height = sideways ? PICTURE.width : PICTURE.height
  const sheet = frame.found ? sheetToPicture(frame.dots) : null
  let sights = shift ? frame.sights : null
  if (sights && sheet && shift) {
    const by = sheet.turnBy({ x: (shift.dx * DISC_PAPER_MM) / 25, y: (-shift.dy * DISC_PAPER_MM) / 25 })
    sights = { x: sights.x + by.x, y: sights.y + by.y }
  }
  const off = sights && (sights.x < 0 || sights.x > PICTURE.width || sights.y < 0 || sights.y > PICTURE.height)
  return (
    <figure className={sideways ? 'cam-view sideways' : 'cam-view'}>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="What the camera sees">
        <g transform={`translate(${width / 2} ${height / 2}) rotate(${-90 * turn}) translate(${-PICTURE.width / 2} ${-PICTURE.height / 2})`}>
        <image href={`data:image/jpeg;base64,${frame.jpeg}`} width={PICTURE.width} height={PICTURE.height} />
        {frame.dots.map((d, i) => <circle key={i} cx={d.x} cy={d.y} r={sheet ? Math.max(5, (DOT_MM / 2) * sheet.scale + 2) : 6} className={sheet ? 'cv-dot' : 'cv-spot'} />)}
        {sheet && [-2, -1, 0, 1, 2].map((k, i) => {
          const c = sheet.at({ x: k * DISC_PAPER_MM, y: 0 }), label = sheet.at({ x: k * DISC_PAPER_MM, y: 24 })
          return (
            <g key={k}>
              <circle cx={c.x} cy={c.y} r={Math.max(1.5, (DISC_WIDTH_PAPER_MM[position] / 2) * sheet.scale)} className="cv-disc" />
              <text x={label.x} y={label.y} className="cv-label" transform={`rotate(${90 * turn} ${label.x} ${label.y})`}>{'ABCDE'[i]}</text>
            </g>
          )
        })}
        {sights && !off && <path d={`M${sights.x - 12},${sights.y} h24 M${sights.x},${sights.y - 12} v24`} className="cv-sights" />}
        </g>
      </svg>
      <figcaption className="meta">
        {stale ? 'This picture is old: nothing new has arrived. ' : ''}
        {sheet ? 'Sheet found: all five dots (green).' : `Sheet not found: ${frame.dots.length} dark spot${frame.dots.length === 1 ? '' : 's'} (orange), and it needs all five big dots.`}
        {brightness === null ? '' : ` Brightness ${brightness} of 255.`}
        {sights ? (off ? ' Where your sights point is outside the picture.' : ' The blue cross is where the trainer takes your sights to point.') : ' The blue cross appears once it is zeroed.'}
      </figcaption>
    </figure>
  )
}
