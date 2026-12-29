import { raisedCutout } from '../raisedCutout'
import type { DesertFeature } from './catalog'

type Context = CanvasRenderingContext2D
type Landmark = Exclude<DesertFeature, 'palm' | 'mesa'>
type Panel = { x: number; y: number; width: number; height: number; radius?: number }
type Outline = Panel | string
type Surface = { outline: Outline; lift: number }

// Coordinates follow the authored 256px atlas cells. Separate overlapping
// surfaces follow their actual footprint, including the fronts and equipment.
const ROUTE: readonly (readonly Surface[])[] = [
  [
    { outline: { x: 66, y: 57, width: 111, height: 45, radius: 2 }, lift: 6 },
    { outline: { x: 55, y: 109, width: 139, height: 32 }, lift: 8 },
  ],
  [
    { outline: { x: 52, y: 60, width: 100, height: 76 }, lift: 8 },
    { outline: { x: 145, y: 75, width: 49, height: 63, radius: 2 }, lift: 5 },
  ],
  [
    { outline: { x: 63, y: 56, width: 121, height: 83 }, lift: 7 },
    { outline: { x: 98, y: 61, width: 50, height: 50, radius: 25 }, lift: 5 },
  ],
  [
    { outline: { x: 67, y: 64, width: 116, height: 60, radius: 2 }, lift: 7 },
    { outline: { x: 77, y: 114, width: 94, height: 19 }, lift: 5 },
  ],
  [{ outline: 'M43 56 H206 V104 H204 V155 H171 V104 H79 V155 H45 V104 H43 Z', lift: 7 }],
  [
    { outline: { x: 48, y: 69, width: 151, height: 72, radius: 17 }, lift: 8 },
    { outline: { x: 158, y: 83, width: 34, height: 34, radius: 17 }, lift: 4 },
  ],
  [
    { outline: { x: 69, y: 58, width: 117, height: 78 }, lift: 7 },
    { outline: { x: 55, y: 109, width: 145, height: 38 }, lift: 8 },
  ],
  [
    { outline: { x: 65, y: 64, width: 125, height: 32, radius: 2 }, lift: 6 },
    { outline: { x: 68, y: 94, width: 119, height: 20 }, lift: 6 },
    { outline: { x: 58, y: 179, width: 48, height: 24, radius: 2 }, lift: 4 },
  ],
]
const GHOST: readonly (readonly Surface[])[] = [
  [
    { outline: 'M54 66 L185 58 L191 143 L59 151 Z', lift: 7 },
    { outline: 'M70 51 L137 46 L142 115 L75 120 Z', lift: 8 },
  ],
  [{ outline: { x: 65, y: 56, width: 124, height: 28, radius: 2 }, lift: 6 }],
  [{ outline: { x: 67, y: 83, width: 118, height: 57 }, lift: 7 }],
  [
    { outline: { x: 138, y: 156, width: 36, height: 27 }, lift: 5 },
    { outline: { x: 74, y: 67, width: 80, height: 80, radius: 40 }, lift: 12 },
  ],
]
const AREA: readonly (readonly Surface[])[] = [
  [
    { outline: { x: 48, y: 63, width: 92, height: 80 }, lift: 10 },
    { outline: { x: 148, y: 69, width: 54, height: 40, radius: 2 }, lift: 7 },
  ],
  [
    { outline: { x: 59, y: 71, width: 74, height: 74, radius: 37 }, lift: 11 },
    { outline: { x: 149, y: 99, width: 55, height: 68, radius: 2 }, lift: 6 },
  ],
  [{ outline: { x: 54, y: 67, width: 142, height: 77, radius: 2 }, lift: 9 }],
  [
    { outline: { x: 48, y: 70, width: 106, height: 73, radius: 2 }, lift: 9 },
    { outline: { x: 150, y: 104, width: 54, height: 49, radius: 2 }, lift: 6 },
    { outline: { x: 150, y: 156, width: 37, height: 22, radius: 2 }, lift: 5 },
  ],
  [
    { outline: { x: 152, y: 69, width: 45, height: 57, radius: 2 }, lift: 7 },
    { outline: { x: 76, y: 74, width: 64, height: 64, radius: 32 }, lift: 9 },
  ],
  [
    { outline: { x: 57, y: 66, width: 138, height: 57, radius: 2 }, lift: 8 },
    { outline: { x: 70, y: 128, width: 34, height: 34, radius: 17 }, lift: 10 },
    { outline: { x: 155, y: 126, width: 34, height: 34, radius: 17 }, lift: 10 },
  ],
  [{ outline: { x: 81, y: 61, width: 60, height: 60, radius: 30 }, lift: 10 }],
  [{ outline: { x: 108, y: 85, width: 68, height: 68, radius: 34 }, lift: 6 }],
]
const TENTS: readonly Panel[] = [
  { x: 58, y: 124, width: 70, height: 48 },
  { x: 58, y: 79, width: 70, height: 52 },
  { x: 119, y: 78, width: 67, height: 51 },
  { x: 115, y: 62, width: 68, height: 40 },
]
const TENT_HEIGHT = 8
const CAMP: readonly (readonly Surface[])[] = TENTS.map(tent => [{ outline: tent, lift: TENT_HEIGHT }])
const STRIP: readonly (readonly Surface[])[] = [
  [
    { outline: { x: 22, y: 87, width: 32, height: 32, radius: 16 }, lift: 5 },
    { outline: { x: 200, y: 87, width: 32, height: 32, radius: 16 }, lift: 5 },
    { outline: { x: 102, y: 21, width: 52, height: 54, radius: 26 }, lift: 10 },
  ],
  [
    { outline: { x: 94, y: 94, width: 68, height: 67, radius: 33 }, lift: 9 },
    { outline: { x: 114, y: 113, width: 28, height: 28, radius: 14 }, lift: 5 },
  ],
  [
    { outline: { x: 45, y: 26, width: 164, height: 29, radius: 5 }, lift: 8 },
    { outline: 'M69 120 L128 97 L188 120 Z', lift: 5 },
  ],
  [
    { outline: 'M31 30 L128 124 L222 30 L226 30 L132 129 L225 224 H220 L128 133 L35 225 H30 L124 129 L28 32 Z', lift: 4 },
    { outline: { x: 121, y: 120, width: 16, height: 16, radius: 8 }, lift: 6 },
  ],
  [
    { outline: 'M104 24 Q128 17 151 24 L139 64 H117 Z', lift: 8 },
    { outline: 'M104 220 L119 186 H135 L150 220 Z', lift: 6 },
  ],
  [
    { outline: { x: 90, y: 32, width: 24, height: 24, radius: 12 }, lift: 7 },
    { outline: { x: 138, y: 32, width: 24, height: 24, radius: 12 }, lift: 7 },
    { outline: { x: 34, y: 139, width: 25, height: 25, radius: 12 }, lift: 7 },
    { outline: { x: 193, y: 139, width: 25, height: 25, radius: 12 }, lift: 7 },
  ],
  [
    { outline: 'M82 209 A46 46 0 0 1 174 209 Z', lift: 7 },
    { outline: { x: 66, y: 26, width: 23, height: 23, radius: 11 }, lift: 5 },
    { outline: { x: 159, y: 26, width: 23, height: 23, radius: 11 }, lift: 5 },
  ],
  [
    { outline: { x: 53, y: 42, width: 150, height: 151, radius: 75 }, lift: 9 },
    { outline: { x: 105, y: 99, width: 44, height: 40, radius: 20 }, lift: 6 },
  ],
]
const SURFACES = { roadhouse: ROUTE, frontier: GHOST, hangar: AREA, paddock: CAMP, casino: STRIP }

const METAL = { day: ['#fff0c8bc', '#895a4354'], night: ['#c1e5ff91', '#171b346d'] }
const MATERIAL = {
  roadhouse: METAL,
  frontier: { day: ['#e9bf8496', '#65473794'], night: ['#bba7b67a', '#2b182a90'] },
  hangar: { day: ['#e8f0efb7', '#34485665'], night: ['#93b7dbab', '#101a2d88'] },
  paddock: { day: ['#ffe0d1a8', '#70505d83'], night: ['#d9c8e895', '#342b448e'] },
  casino: { day: ['#fff0b6d3', '#72513a7d'], night: ['#ffe49c9d', '#2d203977'] },
} as const
const EDGE = { near: 33, far: 205, width: 1.9, apron: 3.5 }
const HALF = .5
const GUYLINE = { reach: 7, anchor: 2.4, width: 1.15 }

function outlinePath(outline: Outline): Path2D {
  if (typeof outline === 'string') return new Path2D(outline)
  const { x, y, width, height, radius = 0 } = outline
  const path = new Path2D()
  path.roundRect(x, y, width, height, radius)
  return path
}

function tentLines(ctx: Context, { x, y, width }: Panel, night: boolean): void {
  const { reach, anchor } = GUYLINE
  ctx.strokeStyle = night ? '#968ca6ae' : '#efe3bca6'
  ctx.fillStyle = night ? '#57546a' : '#96734f'
  ctx.lineWidth = GUYLINE.width
  ctx.beginPath()
  for (const direction of [-1, 1]) {
    const corner = direction < 0 ? x : x + width
    const peg = corner + direction * reach
    ctx.moveTo(corner, y)
    ctx.lineTo(peg, y - reach)
    ctx.fillRect(peg - anchor * HALF, y - reach, anchor, anchor)
  }
  ctx.stroke()
}

// The fascia casts its own silhouette. Recover the authored texture and
// paint finish inside the raised edge from the existing cutout.
function raisedSurface(ctx: Context, image: HTMLCanvasElement, { outline, lift }: Surface, edge: CanvasGradient, night: boolean): void {
  const path = outlinePath(outline)
  ctx.save()
  ctx.fillStyle = night ? '#202335' : '#80604b'
  ctx.strokeStyle = ctx.fillStyle
  raisedCutout(ctx, lift, night, () => ctx.fill(path))
  ctx.lineWidth = EDGE.apron
  ctx.lineJoin = 'round'
  ctx.stroke(path)
  ctx.clip(path)
  ctx.drawImage(image, 0, 0)
  ctx.strokeStyle = edge
  ctx.lineWidth = EDGE.width
  ctx.stroke(path)
  ctx.restore()
}

/** Reuse the atlas cutout in cell coordinates while building the static lot. */
export function drawDesertLotRelief(ctx: Context, feature: Landmark, variant: number, night: boolean, image: HTMLCanvasElement): void {
  const surfaces = SURFACES[feature][variant]
  if (!surfaces) throw new Error('Missing Desert lot relief')
  const [highlight, shade] = MATERIAL[feature][night ? 'night' : 'day']
  const edge = ctx.createLinearGradient(EDGE.near, EDGE.near, EDGE.far, EDGE.far)
  edge.addColorStop(0, highlight)
  edge.addColorStop(1, shade)
  const tent = TENTS[variant]
  if (feature === 'paddock' && tent) tentLines(ctx, tent, night)
  for (const surface of surfaces) raisedSurface(ctx, image, surface, edge, night)
}
