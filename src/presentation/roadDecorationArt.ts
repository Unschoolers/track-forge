import type { Vector2 } from '@/domain/model'
import type { RoadDecoration } from '@/domain/track/roadDecoration'
import type { RoadRibbonSample } from '@/domain/track/trackGeometry'

export interface DecorationPolygon {
  readonly points: readonly Vector2[]
  readonly color: number
  readonly alpha: number
}

type Vertex = readonly [right: number, forward: number]
type Paint = number | 'white' | 'yellow'
type ArtPoint = { readonly x: number; readonly y: number }
type ArtShape = { readonly color: Paint; readonly alpha?: number } & (
  { readonly points: readonly ArtPoint[] } |
  (ArtPoint & { readonly width: number; readonly height: number }) |
  (ArtPoint & { readonly radius: number })
)

const INK = 0x161c25
const SIDES = [-1, 1] as const
const HALF = 0.5
const DISC_SIDES = 10
const MARKING_COLORS = {
  day: { white: 0xfff9e7, yellow: 0xffcb36 },
  night: { white: 0xcbd3d8, yellow: 0xfcb045 },
} as const

/** Local coordinates are relative to the driver, including on reversed circuits. */
export class RoadStamp {
  readonly polygons: DecorationPolygon[] = []
  readonly white: number
  readonly yellow: number

  constructor(
    readonly sample: RoadRibbonSample, readonly direction: number, readonly night: boolean,
  ) {
    const palette = MARKING_COLORS[night ? 'night' : 'day']
    this.white = palette.white
    this.yellow = palette.yellow
  }

  point([right, forward]: Vertex): Vector2 {
    const { center, tangent, normal } = this.sample
    return {
      x: center.x + this.direction * (normal.x * right + tangent.x * forward),
      y: center.y + this.direction * (normal.y * right + tangent.y * forward),
    }
  }
}

interface ArtPlacement {
  readonly offsetX?: number
  readonly mirrorX?: -1 | 1
  readonly mirrorY?: -1 | 1
}

interface ArtPolygon {
  readonly points: readonly Vertex[]
  readonly color: Paint
  readonly alpha: number
}

function artVertices(shape: ArtShape, { offsetX = 0, mirrorX = 1, mirrorY = 1 }: ArtPlacement): readonly Vertex[] {
  if ('points' in shape) {
    return shape.points.map(({ x, y }) => [offsetX + x * mirrorX, y * mirrorY])
  }
  const x = offsetX + shape.x * mirrorX
  const y = shape.y * mirrorY
  if ('radius' in shape) {
    return Array.from({ length: DISC_SIDES }, (_, index) => {
      const angle = index * Math.PI / (DISC_SIDES * HALF)
      return [x + shape.radius * Math.cos(angle), y + shape.radius * Math.sin(angle)]
    })
  }
  const w = shape.width * HALF, h = shape.height * HALF
  return [[x - w, y - h], [x + w, y - h], [x + w, y + h], [x - w, y + h]]
}

function placeArt(shapes: readonly ArtShape[], placement: ArtPlacement = {}): readonly ArtPolygon[] {
  return shapes.map(shape => ({
    points: artVertices(shape, placement),
    color: shape.color,
    alpha: shape.alpha ?? 1,
  }))
}

function paintArt(stamp: RoadStamp, art: readonly ArtPolygon[]): void {
  for (const { points, color, alpha } of art) {
    stamp.polygons.push({
      points: points.map(point => stamp.point(point)),
      color: typeof color === 'number' ? color : stamp[color],
      alpha,
    })
  }
}

const CROSSWALK_STRIPES = {
  count: 9,
  start: -28,
  spacing: 7,
  art: [
    { color: INK, x: 0, y: -0.5, width: 4.8, height: 25, alpha: 0.42 },
    { color: 'white', x: 0, y: 0, width: 4.4, height: 24, alpha: 0.92 },
  ],
} as const
const CROSSWALK_ACCENT = [
  { color: 'white', x: 15, y: -18, width: 29, height: 2.2, alpha: 0.88 },
  { color: 'yellow', x: 34, y: 0, width: 2.5, height: 26 },
] as const

// Small bevelled rubber foot, tapered body, reflective stripe and hollow tip.
export const CONE_STAMP_OFFSET = 34
const CONE = {
  offset: CONE_STAMP_OFFSET,
  art: [
    { color: INK, points: [{ x: -5, y: -5 }, { x: 4, y: -7 }, { x: 10, y: -5 }, { x: 8, y: 0 }, { x: -3, y: 3 }], alpha: 0.47 },
    { color: INK, x: 0, y: -1, width: 11, height: 9 },
    { color: 0xbd3616, x: 0, y: -0.4, width: 9.6, height: 7.6 },
    { color: 0xff661c, points: [{ x: -4.6, y: -3 }, { x: 4.6, y: -3 }, { x: 1.5, y: 7 }, { x: -1.5, y: 7 }] },
    { color: 0xffb54c, points: [{ x: -4, y: -2.5 }, { x: -2, y: -2.5 }, { x: -0.4, y: 7 }, { x: -1.4, y: 7 }] },
    { color: 0xc1340b, points: [{ x: 1.8, y: -3 }, { x: 4.6, y: -3 }, { x: 1.5, y: 7 }, { x: 0.9, y: 7 }], alpha: 0.85 },
    { color: 0xfff7df, points: [{ x: -3.4, y: 0.7 }, { x: 3.4, y: 0.7 }, { x: 2.6, y: 3.3 }, { x: -2.6, y: 3.3 }] },
    { color: 0x7c2618, x: 0, y: 6.7, width: 2, height: 0.8 },
  ],
} as const

const ARROW = {
  offset: 15,
  art: [
    { color: 'white', x: 0, y: -5, width: 4.2, height: 18, alpha: 0.94 },
    { color: 'white', points: [{ x: -9, y: 0 }, { x: 0, y: 14 }, { x: 9, y: 0 }, { x: 3, y: 2.4 }, { x: -3, y: 2.4 }], alpha: 0.94 },
  ],
} as const

const CHEVRON = [
  { color: INK, points: [{ x: 0, y: 14 }, { x: 30, y: -2 }, { x: 30, y: -12 }, { x: 0, y: 4 }], alpha: 0.84 },
  { color: 'yellow', points: [{ x: 0, y: 13 }, { x: 30, y: -3 }, { x: 30, y: -8 }, { x: 0, y: 8 }] },
  { color: 'yellow', x: 32.5, y: -1, width: 2, height: 11 },
] as const

const SIGNAL = {
  offset: 39,
  art: [
    { color: INK, x: 2, y: -2, width: 10, height: 22, alpha: 0.45 },
    { color: 0x10141b, x: 0, y: 0, width: 10, height: 22 },
    { color: 0x515866, x: -4, y: 0, width: 0.8, height: 20 },
    { color: 0x622022, x: 0, y: 6.5, radius: 2.6 },
    { color: 0x725329, x: 0, y: 0, radius: 2.6 },
    { color: 0x117249, x: 0, y: -6.5, radius: 3.3 },
    { color: 0x66ff9c, x: 0, y: -6.5, radius: 2.4 },
    { color: 0xebffdf, x: -0.5, y: -6, radius: 1 },
  ],
} as const
const INTERSECTION_LINES = [
  { color: 'white', x: 0, y: 18, width: 61, height: 2.6 },
  { color: 'yellow', x: 0, y: 13, width: 60, height: 1.3 },
  { color: 'yellow', x: 29.5, y: 0, width: 1.3, height: 26 },
] as const
const INTERSECTION_HATCH = {
  spacing: 18,
  art: [
    { color: 'yellow', points: [{ x: -10, y: -13 }, { x: -8, y: -13 }, { x: 10, y: 13 }, { x: 8, y: 13 }], alpha: 0.9 },
    { color: 'yellow', points: [{ x: 10, y: -13 }, { x: 8, y: -13 }, { x: -10, y: 13 }, { x: -8, y: 13 }], alpha: 0.9 },
  ],
} as const

const PARKING = {
  offset: 24,
  art: [
    { color: 'white', x: 0, y: 0, width: 20, height: 1.4, alpha: 0.88 },
    { color: 0x3276b7, x: 0, y: 14, width: 13, height: 17, alpha: 0.94 },
    { color: 'white', x: -3, y: 14, width: 1.8, height: 11 },
    { color: 'white', x: 0, y: 19, width: 7, height: 1.7 },
    { color: 'white', x: 0, y: 14, width: 7, height: 1.7 },
    { color: 'white', x: 3, y: 16.5, width: 1.8, height: 5 },
  ],
} as const

const BUS_STOP = [
  { color: 0xe5a925, x: 18, y: 0, width: 27, height: 52, alpha: 0.19 },
  { color: 'yellow', x: 32, y: 0, width: 2, height: 54 },
  { color: 'yellow', x: 18, y: -26, width: 29, height: 2 },
  { color: 'yellow', x: 18, y: 26, width: 29, height: 2 },
  { color: 'yellow', x: 4, y: -20, width: 2, height: 6 },
  { color: 'yellow', x: 4, y: -10, width: 2, height: 6 },
  { color: 'yellow', x: 4, y: 0, width: 2, height: 6 },
  { color: 'yellow', x: 4, y: 10, width: 2, height: 6 },
  { color: 'yellow', x: 4, y: 20, width: 2, height: 6 },
  // Stencil bus pictogram with wheels, windscreens and lights.
  { color: 'yellow', x: 18, y: 0, width: 18, height: 23 },
  { color: INK, x: 18, y: 2.5, width: 14, height: 9 },
  { color: INK, x: 18, y: 9, width: 8, height: 1.5 },
  { color: INK, x: 12, y: -7.5, radius: 1.5 },
  { color: 'yellow', x: 12, y: -12, width: 3, height: 4 },
  { color: INK, x: 24, y: -7.5, radius: 1.5 },
  { color: 'yellow', x: 24, y: -12, width: 3, height: 4 },
] as const

const PATCH = {
  left: -10,
  right: 9,
  inset: { x: 0.92, y: 0.93 },
  outline: { color: 0x10171b, alpha: 0.72 },
  fill: { color: 0x313c45, alpha: 0.91 },
  grain: {
    count: 12, period: 19, center: 9, stepX: 13, stepY: 7,
    widths: 3, height: 0.7, light: 0x919695, dark: 0x0a1117, alpha: 0.42,
  },
} as const
const PATCH_EDGE = [{ x: -15, y: -13 }, { x: 8, y: -15 }, { x: 14, y: -9 }, { x: 12, y: 9 }, { x: 5, y: 14 }, { x: -14, y: 12 }]
const PATCH_CRACK = [
  { x: 2, y: 2 }, { x: 6, y: 7 }, { x: 4, y: 9 }, { x: 8, y: 15 }, { x: 2, y: 9 }, { x: 4, y: 7 },
]

function patchArt(offsetX: number): readonly ArtPolygon[] {
  const { outline, fill, inset, grain } = PATCH
  return placeArt([
    { ...outline, points: PATCH_EDGE },
    { ...fill, points: PATCH_EDGE.map(({ x, y }) => ({ x: x * inset.x, y: y * inset.y })) },
    ...Array.from({ length: grain.count }, (_, index) => ({
      x: (index * grain.stepX % grain.period) - grain.center,
      y: (index * grain.stepY % grain.period) - grain.center,
      width: 1 + index % grain.widths,
      height: grain.height,
      color: index % SIDES.length ? grain.light : grain.dark,
      alpha: grain.alpha,
    })),
    { color: INK, points: PATCH_CRACK },
  ], { offsetX })
}

const crosswalk = [
  ...Array.from({ length: CROSSWALK_STRIPES.count }, (_, index) =>
    placeArt(CROSSWALK_STRIPES.art, { offsetX: CROSSWALK_STRIPES.start + index * CROSSWALK_STRIPES.spacing })).flat(),
  ...SIDES.flatMap(side => placeArt(CROSSWALK_ACCENT, { mirrorX: side, mirrorY: side })),
]
const intersection = [
  ...SIDES.flatMap(side => [
    ...placeArt(SIGNAL.art, { offsetX: side * SIGNAL.offset }),
    ...placeArt(INTERSECTION_LINES, { mirrorX: side, mirrorY: side }),
  ]),
  ...[-1, 0, 1].flatMap(column => placeArt(INTERSECTION_HATCH.art, { offsetX: column * INTERSECTION_HATCH.spacing })),
]
const coneLeft = placeArt(CONE.art, { offsetX: -CONE.offset })
const coneRight = placeArt(CONE.art, { offsetX: CONE.offset })
const patchLeft = patchArt(PATCH.left)
const patchRight = patchArt(PATCH.right)

type StampArt = { readonly spacing: number; readonly draw: (stamp: RoadStamp, index: number) => void }

function preset(spacing: number, polygons: readonly ArtPolygon[]): StampArt {
  return { spacing, draw: stamp => paintArt(stamp, polygons) }
}

const STAMP_SPACING = {
  arrows: 75,
  chevrons: 33,
  parking: 32,
  patches: 66,
  cones: 33,
} as const

export const STAMPS: Record<Exclude<RoadDecoration, 'curbs' | 'highway'>, StampArt> = {
  crosswalk: preset(Infinity, crosswalk),
  intersection: preset(Infinity, intersection),
  'bus-stop': preset(Infinity, placeArt(BUS_STOP)),
  arrows: preset(STAMP_SPACING.arrows, SIDES.flatMap(side => placeArt(ARROW.art, { offsetX: side * ARROW.offset }))),
  chevrons: preset(STAMP_SPACING.chevrons, SIDES.flatMap(side => placeArt(CHEVRON, { mirrorX: side }))),
  parking: preset(STAMP_SPACING.parking, SIDES.flatMap(side => placeArt(PARKING.art, { offsetX: side * PARKING.offset }))),
  patches: { spacing: STAMP_SPACING.patches, draw: (stamp, index) => paintArt(stamp, index % SIDES.length ? patchRight : patchLeft) },
  cones: preset(STAMP_SPACING.cones, [...coneLeft, ...coneRight]),
  'cones-left': preset(STAMP_SPACING.cones, coneLeft),
  'cones-right': preset(STAMP_SPACING.cones, coneRight),
}
