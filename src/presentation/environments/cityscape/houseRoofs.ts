import { drawRoofLantern } from '../roofGlazing'
import { districtPigment } from '../districtPaint'
import { houseLightsOn } from '../districtCatalog'
import { raisedCutout } from '../raisedCutout'

type Context = CanvasRenderingContext2D
interface Wing { x: number; y: number; w: number; h: number; window?: boolean }

// Upper storeys follow the original hips, leaving the garden, glasshouse,
// washing line and the two copper turrets visible from straight overhead.
export const WINGS: readonly Wing[][] = [
  [{ x: 52, y: 68, w: 88, h: 65, window: true }],
  [{ x: 27, y: 88, w: 139, h: 40 }, { x: 72, y: 53, w: 48, h: 85, window: true }],
  [{ x: 22, y: 45, w: 81, h: 116 }, { x: 69, y: 91, w: 94, h: 49, window: true }],
  [{ x: 25, y: 39, w: 119, h: 54, window: true }],
  [{ x: 20, y: 28, w: 149, h: 38 }, { x: 13, y: 62, w: 48, h: 64, window: true }],
  [],
  [{ x: 65, y: 63, w: 62, h: 64 }],
  [{ x: 14, y: 43, w: 54, h: 94, window: true }, { x: 20, y: 32, w: 134, h: 46 }],
  [{ x: 25, y: 41, w: 83, h: 63, window: true }],
  [{ x: 26, y: 72, w: 54, h: 34 }, { x: 109, y: 72, w: 54, h: 34 }],
  [{ x: 17, y: 23, w: 70, h: 66, window: true }],
  [{ x: 62, y: 43, w: 69, h: 88, window: true }],
]
const TILES: Record<string, { day: string; night: string }> = {
  Clay: { day: '#b85732', night: '#663c3c' }, Slate: { day: '#53677b', night: '#2d3a54' },
  Copper: { day: '#448480', night: '#24505b' }, Rust: { day: '#a13c2c', night: '#5b323b' },
  Ochre: { day: '#ba803d', night: '#695039' }, Moss: { day: '#72804a', night: '#3e5343' },
  Zinc: { day: '#777677', night: '#414567' },
}
const GLASSHOUSE = { cell: 5, x: 38, y: 59, w: 44, h: 70 }
const HALF = .5
const PITCH = { repeat: 2, eave: 3, row: 6, tile: 9, bond: 4, seam: 1.4, hip: 4, ridge: 2, rise: 16 }
const PANE = { w: 25, h: 14, frame: 3, bar: 1.8, rise: 6, inset: .23 }
const DARK_TILE = '#210f1845'
const WEATHER = [DARK_TILE, '#ffe9b917', '#ffe9b939', '#351c230e', '#1a0b1521']

function tileCourses(ctx: Context, w: number, h: number): void {
  const { row, tile, bond, seam } = PITCH
  let course = 0
  for (let y = 0; y < h; y += row) {
    const height = Math.min(row, h - y)
    let n = course
    for (let x = course % PITCH.repeat ? -bond : 0; x < w; x += tile) {
      const left = Math.max(x, 0)
      ctx.fillStyle = WEATHER[n % WEATHER.length] ?? DARK_TILE
      ctx.fillRect(left, y, Math.min(x + tile, w) - left - 1, height)
      n += bond
    }
    ctx.fillStyle = '#160e1d55'
    ctx.fillRect(0, y + height - seam, w, seam)
    ctx.fillStyle = '#ffdfac45'
    ctx.fillRect(0, y, w, 1)
    course++
  }
}

function slopes(ctx: Context, w: number, h: number, night: boolean): void {
  const span = Math.min(w, h) * HALF
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.lineTo(w, 0)
  ctx.lineTo(w - span, span)
  ctx.lineTo(span, span)
  ctx.closePath()
  ctx.fillStyle = night ? '#99b0ea32' : '#fff4be54'
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(w, 0)
  ctx.lineTo(w, h)
  ctx.lineTo(w - span, h - span)
  ctx.lineTo(w - span, span)
  ctx.closePath()
  ctx.fillStyle = '#130e2290'
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(0, h)
  ctx.lineTo(w, h)
  ctx.lineTo(w - span, h - span)
  ctx.lineTo(span, h - span)
  ctx.closePath()
  ctx.fillStyle = '#27111e4c'
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.lineTo(span, span)
  ctx.lineTo(w - span, h - span)
  ctx.lineTo(w, h)
  ctx.moveTo(w, 0)
  ctx.lineTo(w - span, span)
  ctx.moveTo(0, h)
  ctx.lineTo(span, h - span)
  ctx.strokeStyle = '#331a23c9'
  ctx.lineWidth = PITCH.hip
  ctx.stroke()
  ctx.strokeStyle = night ? '#76869a' : '#d2ad82'
  ctx.lineWidth = PITCH.ridge
  ctx.stroke()
}

function skylight(ctx: Context, wing: Wing, lit: boolean, night: boolean): void {
  const { w, h, frame, bar, rise, inset } = PANE
  const left = (wing.w - w) * HALF
  const top = wing.h * (1 - inset) - h * HALF
  ctx.fillStyle = night ? '#30232a' : '#523832'
  raisedCutout(ctx, rise, night, () => ctx.fillRect(left - frame, top - frame, w + frame + frame, h + frame + frame))
  ctx.fillStyle = lit ? '#ffbf59' : '#2a5167'
  ctx.fillRect(left, top, w, h)
  const sky = night ? '#45617a' : '#97c6ce'
  ctx.fillStyle = lit ? '#fff5b8' : sky
  ctx.fillRect(left, top, w, h * HALF)
  ctx.fillStyle = night ? '#513237' : '#dcc6a5'
  ctx.fillRect(left + w * HALF - bar * HALF, top, bar, h)
  ctx.fillRect(left, top + h * HALF, w, bar)
}

export function drawHouseRoofs(ctx: Context, cell: number, finish: number, night: boolean): void {
  const color = TILES[districtPigment('old-town-block', cell, finish).name]
  const wings = WINGS[cell]
  if (!color || !wings) throw new Error('Unknown house roof')
  if (cell === GLASSHOUSE.cell) drawRoofLantern(ctx, GLASSHOUSE, night)
  const { eave, rise } = PITCH
  for (const wing of wings) {
    const { x, y, w, h } = wing
    ctx.save()
    ctx.translate(x, y)
    ctx.fillStyle = night ? '#101824' : '#48302a'
    raisedCutout(ctx, rise, night, () => ctx.fillRect(-eave, -eave, w + eave + eave, h + eave + eave))
    ctx.fillStyle = night ? color.night : color.day
    ctx.fillRect(0, 0, w, h)
    tileCourses(ctx, w, h)
    slopes(ctx, w, h, night)
    if (wing.window) skylight(ctx, wing, night && houseLightsOn(cell, finish), night)
    ctx.restore()
  }
}
