import { raisedCutout } from '../raisedCutout'
import type { DesertFeature } from './catalog'

type Context = CanvasRenderingContext2D
type Landmark = Exclude<DesertFeature, 'palm' | 'mesa' | 'casino'>
type Panel = { x: number; y: number; width: number; height: number; radius?: number }
type Point = { x: number; y: number }
type Polygon = readonly Point[]
type Outline = Panel | Polygon
type Surface = { outline: Outline; lift: number; inset?: true }
type RoofOptions = { night: boolean; apron: boolean }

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
    { outline: { x: 98, y: 61, width: 50, height: 50, radius: 25 }, lift: 5, inset: true },
  ],
  [
    { outline: { x: 67, y: 64, width: 116, height: 60, radius: 2 }, lift: 7 },
    { outline: { x: 77, y: 114, width: 94, height: 19 }, lift: 5 },
  ],
  [{ outline: [
    { x: 43, y: 56 }, { x: 206, y: 56 }, { x: 206, y: 104 }, { x: 204, y: 104 },
    { x: 204, y: 155 }, { x: 171, y: 155 }, { x: 171, y: 104 }, { x: 79, y: 104 },
    { x: 79, y: 155 }, { x: 45, y: 155 }, { x: 45, y: 104 }, { x: 43, y: 104 },
  ], lift: 7 }],
  [
    { outline: { x: 48, y: 69, width: 151, height: 72, radius: 17 }, lift: 8 },
    { outline: { x: 158, y: 83, width: 34, height: 34, radius: 17 }, lift: 4, inset: true },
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
    { outline: [
      { x: 54, y: 66 }, { x: 185, y: 58 }, { x: 191, y: 143 }, { x: 59, y: 151 },
    ], lift: 7 },
    { outline: [
      { x: 70, y: 51 }, { x: 137, y: 46 }, { x: 142, y: 115 }, { x: 75, y: 120 },
    ], lift: 8 },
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
const SURFACES = { roadhouse: ROUTE, frontier: GHOST, hangar: AREA, paddock: CAMP }

const METAL = { day: ['#fff0c8bc', '#895a4354'], night: ['#c1e5ff91', '#171b346d'] }
const MATERIAL = {
  roadhouse: METAL,
  frontier: { day: ['#e9bf8496', '#65473794'], night: ['#bba7b67a', '#2b182a90'] },
  hangar: { day: ['#e8f0efb7', '#34485665'], night: ['#93b7dbab', '#101a2d88'] },
  paddock: { day: ['#ffe0d1a8', '#70505d83'], night: ['#d9c8e895', '#342b448e'] },
} as const
const WALL = {
  roadhouse: { day: '#543326', night: '#171923' },
  frontier: { day: '#463023', night: '#17131e' },
  hangar: { day: '#1c2b39', night: '#0c1425' },
  paddock: { day: '#25213c', night: '#13152b' },
} as const
const EDGE = { near: 33, far: 205, width: 1.9, apron: 3.5 }
const HALF = .5
const GUYLINE = { reach: 7, anchor: 2.4, width: 1.15 }

const SMALL_CORNER = 2
const ROUND_SEGMENTS = 4
const QUARTER_TURN = Math.PI * HALF

function panelPolygon({ x, y, width, height, radius = 0 }: Panel): Polygon {
  const roundedRadius = Math.min(radius, width * HALF, height * HALF)
  if (roundedRadius <= SMALL_CORNER) {
    return [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }]
  }
  const corners = [
    { x: x + width - roundedRadius, y: y + roundedRadius, start: -QUARTER_TURN },
    { x: x + width - roundedRadius, y: y + height - roundedRadius, start: 0 },
    { x: x + roundedRadius, y: y + height - roundedRadius, start: QUARTER_TURN },
    { x: x + roundedRadius, y: y + roundedRadius, start: Math.PI },
  ]
  return corners.flatMap(({ x: centerX, y: centerY, start }) =>
    Array.from({ length: ROUND_SEGMENTS }, (_, step) => {
      const angle = start + QUARTER_TURN * step / ROUND_SEGMENTS
      return { x: centerX + Math.cos(angle) * roundedRadius, y: centerY + Math.sin(angle) * roundedRadius }
    }),
  )
}

function outlinePolygon(outline: Outline): Polygon {
  return 'x' in outline ? panelPolygon(outline) : outline
}

/** Rooftop plant and signs have no independent ground-level walls. */
export function lotWalls(feature: Landmark, variant: number): readonly Polygon[] {
  return lotSurfaces(feature, variant).filter(surface => !surface.inset).map(surface => outlinePolygon(surface.outline))
}

function outlinePath(outline: Outline): Path2D {
  const path = new Path2D()
  if ('x' in outline) {
    path.roundRect(outline.x, outline.y, outline.width, outline.height, outline.radius ?? 0)
    return path
  }
  const points = outline
  const first = points[0]
  if (!first) return path
  path.moveTo(first.x, first.y)
  for (const point of points.slice(1)) path.lineTo(point.x, point.y)
  path.closePath()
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

// The raised footprint casts its shadow and carries a dark, textured fascia.
function wallSurface(ctx: Context, { outline, lift }: Surface, feature: Landmark, night: boolean): void {
  const path = outlinePath(outline)
  ctx.save()
  ctx.fillStyle = WALL[feature][night ? 'night' : 'day']
  ctx.strokeStyle = ctx.fillStyle
  raisedCutout(ctx, lift, night, () => ctx.fill(path))
  ctx.lineWidth = EDGE.apron
  ctx.lineJoin = 'round'
  ctx.stroke(path)
  ctx.clip(path)
  ctx.strokeStyle = night ? '#080d18' : '#261911'
  ctx.lineWidth = EDGE.width
  ctx.stroke(path)
  ctx.strokeStyle = night ? '#b49a81' : '#c08a5c'
  ctx.lineWidth = 1
  ctx.stroke(path)
  ctx.restore()
}

function roofSurface(ctx: Context, image: HTMLCanvasElement, { outline, lift }: Surface, edge: CanvasGradient, { night, apron }: RoofOptions): void {
  const path = outlinePath(outline)
  ctx.save()
  ctx.fillStyle = night ? '#202335' : '#80604b'
  ctx.strokeStyle = ctx.fillStyle
  raisedCutout(ctx, lift, night, () => ctx.fill(path))
  ctx.lineJoin = 'round'
  if (apron) {
    ctx.lineWidth = EDGE.apron
    ctx.stroke(path)
  }
  ctx.clip(path)
  ctx.drawImage(image, 0, 0)
  ctx.strokeStyle = edge
  ctx.lineWidth = EDGE.width
  ctx.stroke(path)
  ctx.restore()
}

function lotSurfaces(feature: Landmark, variant: number) {
  const surfaces = SURFACES[feature][variant]
  if (!surfaces) throw new Error('Missing Desert lot relief')
  return surfaces
}

function lotEdge(ctx: Context, feature: Landmark, night: boolean): CanvasGradient {
  const [highlight, shade] = MATERIAL[feature][night ? 'night' : 'day']
  const edge = ctx.createLinearGradient(EDGE.near, EDGE.near, EDGE.far, EDGE.far)
  edge.addColorStop(0, highlight)
  edge.addColorStop(1, shade)
  return edge
}

function supports(ctx: Context, feature: Landmark, variant: number, night: boolean): void {
  const tent = TENTS[variant]
  if (feature === 'paddock' && tent) tentLines(ctx, tent, night)
}

/** Reuse the atlas cutout in cell coordinates while building the static lot. */
export function drawDesertLotRelief(ctx: Context, feature: Landmark, variant: number, night: boolean, image: HTMLCanvasElement): void {
  supports(ctx, feature, variant, night)
  const edge = lotEdge(ctx, feature, night)
  for (const surface of lotSurfaces(feature, variant)) roofSurface(ctx, image, surface, edge, { night, apron: true })
}

export function drawDesertLotWalls(ctx: Context, feature: Landmark, variant: number, night: boolean): void {
  supports(ctx, feature, variant, night)
  for (const surface of lotSurfaces(feature, variant)) wallSurface(ctx, surface, feature, night)
}

export function drawDesertLotRoof(ctx: Context, feature: Landmark, variant: number, night: boolean, image: HTMLCanvasElement): void {
  const edge = lotEdge(ctx, feature, night)
  for (const surface of lotSurfaces(feature, variant)) roofSurface(ctx, image, surface, edge, { night, apron: false })
}
