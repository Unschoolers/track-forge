import { isMeadowVerge, MEADOW_VERGES, paintMeadowVerge } from './meadow/verge'
import { insidePromenade, paintPromenade, promenadeCoverage, promenadeFixture, promenadeLightColor } from './desert/promenade'
import { ROAD_GEOMETRY } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import { type SceneryZones, ZONE_CELL_SIZE, ZONE_CELL_HALF_SIZE, type ZoneKind } from '@/domain/track/sceneryZones'
import { zoneCellIndex, type ZoneCellIndex } from '@/domain/track/zoneCellIndex'
import type { RoadRibbonQuad } from './roadRibbonQuads'
import { fillRoadPolygon } from './roadShoulder'
import type { RoadPath } from '@/domain/track/roadPathTypes'
import { BOULEVARD_LENS, boulevardFixture, streetFixture, type Fixture } from './boulevardFixtures'
import { DOCK_LENS, drawDockFence } from './dockFence'
import { repeatPattern } from './terrainBitmapPrimitives'
import { CITY_WALK_WIDTH, DOWNTOWN_WALK_WIDTH, FRONT_ROW_SETBACK, streetSpan } from './streetFrontages'

const HALF = .5
const CURB = ROAD_GEOMETRY.edgeWidth * HALF
const RIGHT_START = 3
const RIGHT_END = 2
const SIDES = [[0, 1], [RIGHT_START, RIGHT_END]] as const
const APRON = { fence: 18, textureScale: .5, stripe: 3.8, wear: 4.6, repeat: 16, tread: 9.5, rut: 2.8 }
type Furniture = Fixture | 'neon' | 'palm'
const FURNITURE = { tree: 19, lamp: 16, neon: 12, palm: 14 }
type Side = (typeof SIDES)[number]
const VERGE_CENTER = 13
const SLAB = { joint: .74, course: 10, lip: 1.4, trim: 2.2, overlap: .8, length: 12 }
const PATINA = ['#2e20172a', '#fff9ea0b', '#39465418', '#1b1e250d', '#fff2bd0b', '#4e3f3421', '#39465418'] as const
const MATERIAL = {
  ...MEADOW_VERGES,
  'city-old-town': ['#b9ab96', '#434451'],
  'city-downtown': ['#a2abae', '#394458'],
  'city-industrial': ['#5f6060', '#293343'],
  'desert-strip': ['#d7a985', '#302843'],
  'city-park': ['#aca889', '#414b4d'],
  spectators: ['#b19c89', '#494154'],
} as const
type Paving = keyof typeof MATERIAL

function paving(kind: ZoneKind | undefined): kind is Paving {
  return kind !== undefined && Object.hasOwn(MATERIAL, kind)
}

// Prefer the first cell behind the walk. On diagonal streets, corners of
// cells painted across the road can still touch this side of the curb.
// Keep thin strokes at the curb and at the first row of houses effective.
const PROBES = [
  CURB + ZONE_CELL_SIZE, CURB + ZONE_CELL_HALF_SIZE, CURB,
  FRONT_ROW_SETBACK - ZONE_CELL_SIZE, FRONT_ROW_SETBACK - ZONE_CELL_HALF_SIZE,
  FRONT_ROW_SETBACK, FRONT_ROW_SETBACK + ZONE_CELL_HALF_SIZE,
]
function material(index: ZoneCellIndex, quad: WalkSegment, [a, b]: Side): Paving | undefined {
  const x = (quad.from.x + quad.to.x) * HALF
  const y = (quad.from.y + quad.to.y) * HALF
  const nx = ((quad.edge[a].x + quad.edge[b].x) * HALF - x) / CURB
  const ny = ((quad.edge[a].y + quad.edge[b].y) * HALF - y) / CURB
  for (const offset of PROBES) {
    const kind = index.kindAt(Math.floor((x + offset * nx) / ZONE_CELL_SIZE), Math.floor((y + offset * ny) / ZONE_CELL_SIZE))
    if (paving(kind)) return kind
  }
}

// Start and end use the ribbon's shared normals, including at the lap seam.
function extend(edge: Vector2, center: Vector2, width: number): Vector2 {
  return { x: edge.x + (edge.x - center.x) * width / CURB, y: edge.y + (edge.y - center.y) * width / CURB }
}

const widthOf = (kind: Paving) => kind === 'city-downtown' || kind === 'desert-strip' ? DOWNTOWN_WALK_WIDTH : CITY_WALK_WIDTH
type Band = (inner: number, outer: number, color: string | CanvasPattern) => void
interface Paint { night: boolean; asphalt: () => CanvasPattern }

function paintApron(band: Band, at: number, paint: Paint): void {
  const { stripe, wear, repeat, tread, rut } = APRON
  band(-SLAB.overlap, CITY_WALK_WIDTH, paint.asphalt())
  band(0, CITY_WALK_WIDTH, paint.night ? '#313a4554' : '#92856f5e')
  band(tread, tread + rut, '#0b122032')
  band(0, SLAB.lip, paint.night ? '#586473' : '#a69d86')
  if (at % repeat < tread) band(stripe, wear, paint.night ? '#e4b560ad' : '#e1b966de')
}

function paintSide(ctx: CanvasRenderingContext2D, quad: RoadRibbonQuad, [a, b]: Side, kind: Paving, paint: Paint): void {
  const start = (width: number) => extend(quad.edge[a], quad.from, width)
  const end = (width: number) => extend(quad.edge[b], quad.to, width)
  const band: Band = (inner, outer, color) => {
    ctx.fillStyle = color
    fillRoadPolygon(ctx, [start(inner), end(inner), end(outer), start(outer)], quad)
  }
  if (isMeadowVerge(kind)) {
    const verge = { at: quad.from.distance, end: quad.to.distance, point: end(VERGE_CENTER) }
    paintMeadowVerge(ctx, band, kind, verge, paint.night)
    return
  }
  if (kind === 'city-industrial') {
    paintApron(band, quad.from.distance, paint)
    return
  }
  const { night } = paint
  const width = widthOf(kind)
  const { joint, course, lip, trim, overlap, length } = SLAB
  const seam = night ? '#1b2837' : '#766d60'
  const light = night ? '#6e707a' : '#ded1b8'
  band(-overlap, width, MATERIAL[kind][night ? 1 : 0])
  const slab = Math.floor(quad.from.distance / length)
  band(trim, course, PATINA[slab % PATINA.length] ?? PATINA[0])
  band(course, width, PATINA[(slab + 1) % PATINA.length] ?? PATINA[0])
  band(course, course + joint, seam)
  if (width > CITY_WALK_WIDTH) band(CITY_WALK_WIDTH, CITY_WALK_WIDTH + joint, seam)
  band(width - joint, width, seam)
  band(0, trim, seam)
  band(0, lip, light)
  if (slab === Math.floor(quad.to.distance / length)) return
  ctx.beginPath()
  // The next quad overpaints the trailing edge, so cut joints at the leading edge.
  const inner = start(lip), outer = start(width)
  ctx.moveTo(inner.x, inner.y)
  ctx.lineTo(outer.x, outer.y)
  ctx.strokeStyle = seam
  ctx.lineWidth = joint
  ctx.stroke()
}

type Edges = readonly (Paving | undefined)[]
type WalkSegment = Pick<RoadRibbonQuad, 'from' | 'to' | 'edge'>

function sampleEdges(index: ZoneCellIndex, quad: WalkSegment): Edges {
  if (quad.from.structure !== 'surface' || quad.to.structure !== 'surface') return []
  return SIDES.map(side => material(index, quad, side))
}

type StripWidths = readonly [start: number, end: number]
type SideWidths = readonly (StripWidths | undefined)[]
type Overview = {
  readonly kind: Paving
  readonly fill: string
  readonly points: WalkSegment['edge']
  readonly litAt?: (fraction: number) => boolean
}

function crossSection(center: Vector2, edge: Vector2) {
  return { center, normal: { x: (edge.x - center.x) / CURB, y: (edge.y - center.y) / CURB } }
}

function stripWidths(index: ZoneCellIndex) {
  // Adjacent quads and the closing lap seam share their actual edge vertices.
  const vertices = new WeakMap<Vector2, number>()
  const sample = (center: Vector2, edge: Vector2) => {
    const known = vertices.get(edge)
    if (known !== undefined) return known
    const weight = promenadeCoverage(index, crossSection(center, edge), PROBES)
    vertices.set(edge, weight)
    return weight
  }
  return (quad: WalkSegment, [a, b]: Side): StripWidths | undefined => {
    const start = sample(quad.from, quad.edge[a])
    const end = sample(quad.to, quad.edge[b])
    if (start || end) return [start, end]
  }
}

function interpolate(a: Vector2, b: Vector2, fraction: number): Vector2 {
  return { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction }
}

function overviewSide(index: ZoneCellIndex, quad: WalkSegment, [a, b]: Side,
  style: { kind: Paving, night: boolean, widths: StripWidths | undefined },
): Overview {
  const { kind, night, widths } = style
  const from = quad.edge[a], to = quad.edge[b]
  const width = widthOf(kind)
  const [start, end] = widths ?? [1, 1]
  return {
    kind, fill: MATERIAL[kind][night ? 1 : 0],
    points: [from, to, extend(to, quad.to, width * end), extend(from, quad.from, width * start)],
    ...(kind === 'desert-strip' && { litAt: (fraction: number) => insidePromenade(index,
      crossSection(interpolate(quad.from, quad.to, fraction), interpolate(from, to, fraction)), PROBES) }),
  }
}

function paintStripSide(ctx: CanvasRenderingContext2D, quad: RoadRibbonQuad, [a, b]: Side,
  [from, to]: StripWidths, night: boolean,
): void {
  const start = (width: number) => extend(quad.edge[a], quad.from, width * from)
  const end = (width: number) => extend(quad.edge[b], quad.to, width * to)
  paintPromenade((inner, outer, color) => {
    ctx.fillStyle = color
    fillRoadPolygon(ctx, [start(inner), end(inner), end(outer), start(outer)], quad)
  }, quad.from.distance, night, MATERIAL['desert-strip'][night ? 1 : 0])
}

function fixture(path: RoadPath, quad: RoadRibbonQuad, side: Side, kind: Paving | undefined): Furniture | undefined {
  if (kind !== 'city-downtown' && kind !== 'city-industrial' && kind !== 'desert-strip') return
  const span = streetSpan(path, quad.from, side[0] === 0)
  const detail = span && streetFixture(span, kind === 'city-industrial')
  if (kind !== 'desert-strip') return detail
  if (detail === 'tree') return 'palm'
  if (detail === 'lamp') return 'neon'
}

function dress(ctx: CanvasRenderingContext2D, quad: RoadRibbonQuad, [a, b]: Side, kind: Furniture, night: boolean): void {
  if (kind === 'palm' || kind === 'neon') {
    promenadeFixture(ctx, extend(quad.edge[a], quad.from, FURNITURE[kind]), kind, quad.from.distance, night)
    return
  }
  if (kind === 'tree' || kind === 'lamp') {
    boulevardFixture(ctx, extend(quad.edge[a], quad.from, FURNITURE[kind]), kind, night)
    return
  }
  const from = extend(quad.edge[a], quad.from, APRON.fence)
  const to = extend(quad.edge[b], quad.to, APRON.fence)
  drawDockFence(ctx, from, to, night, kind)
}

function streetPaint(ctx: CanvasRenderingContext2D, night: boolean, road: HTMLCanvasElement): Paint {
  let texture: CanvasPattern | undefined
  return { night, asphalt: () => {
    if (texture) return texture
    texture = repeatPattern(ctx, road)
    texture.setTransform({ a: APRON.textureScale, d: APRON.textureScale })
    return texture
  } }
}

export interface WalkLight {
  readonly at: Vector2
  readonly angle: number
  readonly color: string
}

const WET_LIGHT_INSET = 19
function addWalkLight(output: WalkLight[], quad: RoadRibbonQuad, [a]: Side, detail?: Furniture): void {
  if (detail !== 'neon' && detail !== 'light' && detail !== 'lamp') return
  const color = detail === 'neon' ? promenadeLightColor(quad.from.distance) : detail === 'lamp' ? BOULEVARD_LENS : DOCK_LENS
  const at = extend(quad.edge[a], quad.from, -WET_LIGHT_INSET)
  output.push({ at, angle: Math.atan2(quad.to.y - quad.from.y, quad.to.x - quad.from.x), color })
}

export function citySidewalks(zones?: SceneryZones, path?: RoadPath) {
  if (!zones?.length) return
  const index = zoneCellIndex(zones)
  // Desert supplies only its filtered Strip layer. City keeps its existing sampling and key.
  const strip = zones[0]?.kind === 'desert-strip' ? stripWidths(index) : undefined
  const widthsFor = (quad: WalkSegment, materials: Edges): SideWidths | undefined =>
    strip && materials.length ? SIDES.map(side => strip(quad, side)) : undefined
  const cache = new WeakMap<RoadRibbonQuad, { materials: Edges; fixtures: (Furniture | undefined)[]; widths: SideWidths | undefined }>()
  const edges = (quad: RoadRibbonQuad) => {
    const known = cache.get(quad)
    if (known) return known
    const materials = sampleEdges(index, quad)
    const widths = widthsFor(quad, materials)
    const fixtures = SIDES.map((side, i) => {
      const kind = materials[i]
      if (!path || (kind === 'desert-strip' && widths?.[i]?.[0] !== 1)) return undefined
      return fixture(path, quad, side, kind)
    })
    const pair = { materials, fixtures, widths }
    cache.set(quad, pair)
    return pair
  }
  return {
    lights(items: readonly RoadRibbonQuad[]): WalkLight[] {
      const result: WalkLight[] = []
      for (const quad of items) {
        if (quad.surface !== 'street') continue
        const { fixtures } = edges(quad)
        for (const [i, side] of SIDES.entries()) addWalkLight(result, quad, side, fixtures[i])
      }
      return result
    },
    overview: (quad: WalkSegment, night: boolean) => {
      const materials = sampleEdges(index, quad)
      const widths = widthsFor(quad, materials)
      return SIDES.flatMap((side, i) => {
        const span = widths?.[i]
        const kind = span ? 'desert-strip' : materials[i]
        return kind ? [overviewSide(index, quad, side, { kind, night, widths: span })] : []
      })
    },
    key: (items: readonly RoadRibbonQuad[]) => JSON.stringify(items.map(edges)),
    paint(ctx: CanvasRenderingContext2D, items: readonly RoadRibbonQuad[], night: boolean, land: Path2D | undefined, road: HTMLCanvasElement) {
      ctx.save()
      if (land) ctx.clip(land, 'evenodd')
      const paint = streetPaint(ctx, night, road)
      for (const quad of items) {
        const { materials, widths } = edges(quad)
        SIDES.forEach((side, i) => {
          const kind = materials[i]
          const span = widths?.[i]
          if (span) paintStripSide(ctx, quad, side, span, night)
          else if (kind && kind !== 'desert-strip') paintSide(ctx, quad, side, kind, paint)
        })
      }
      // Draw the furniture last so a following slab cannot cut off a pool of light.
      for (const quad of items) {
        const { fixtures } = edges(quad)
        SIDES.forEach((side, i) => {
          const detail = fixtures[i]
          if (detail) dress(ctx, quad, side, detail, night)
        })
      }
      ctx.restore()
    },
  }
}
