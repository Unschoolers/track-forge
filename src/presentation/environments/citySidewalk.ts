import { ROAD_GEOMETRY } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import { type SceneryZones, ZONE_CELL_SIZE, ZONE_CELL_HALF_SIZE, type ZoneKind } from '@/domain/track/sceneryZones'
import { zoneCellIndex, type ZoneCellIndex } from '@/domain/track/zoneCellIndex'
import type { RoadRibbonQuad } from './roadRibbonQuads'
import { fillRoadPolygon } from './roadShoulder'
import { CITY_WALK_WIDTH, FRONT_ROW_SETBACK } from './streetFrontages'

const HALF = .5
const CURB = ROAD_GEOMETRY.edgeWidth * HALF
const SIDES = [[0, 1], [3, 2]] as const
type Side = (typeof SIDES)[number]
const SLAB = { joint: .74, course: 10, lip: 1.4, trim: 2.2, overlap: .8, length: 12 }
const PATINA = ['#2e20172a', '#fff9ea0b', '#39465418', '#1b1e250d', '#fff2bd0b', '#4e3f3421', '#39465418'] as const
const MATERIAL = {
  'city-old-town': ['#b9ab96', '#434451'],
  'city-downtown': ['#a2abae', '#394458'],
  'city-industrial': ['#88867b', '#313a45'],
  'city-park': ['#aca889', '#414b4d'],
  spectators: ['#b19c89', '#494154'],
} as const
type Paving = keyof typeof MATERIAL

function paving(kind: ZoneKind | undefined): kind is Paving {
  return kind !== undefined && Object.hasOwn(MATERIAL, kind)
}

// Follow each curb out to the first address. The brush can stop at the house.
// Neither the placement roll nor a cell across the street owns this edge.
function material(index: ZoneCellIndex, quad: WalkSegment, [a, b]: Side): Paving | undefined {
  const x = (quad.from.x + quad.to.x) * HALF
  const y = (quad.from.y + quad.to.y) * HALF
  const nx = ((quad.edge[a].x + quad.edge[b].x) * HALF - x) / CURB
  const ny = ((quad.edge[a].y + quad.edge[b].y) * HALF - y) / CURB
  for (let offset = CURB; offset <= FRONT_ROW_SETBACK + ZONE_CELL_HALF_SIZE; offset += ZONE_CELL_HALF_SIZE) {
    const kind = index.kindAt(Math.floor((x + offset * nx) / ZONE_CELL_SIZE), Math.floor((y + offset * ny) / ZONE_CELL_SIZE))
    if (paving(kind)) return kind
  }
}

// Start and end use the ribbon's shared normals, including at the lap seam.
function extend(edge: Vector2, center: Vector2, width: number): Vector2 {
  return { x: edge.x + (edge.x - center.x) * width / CURB, y: edge.y + (edge.y - center.y) * width / CURB }
}

function paintSide(ctx: CanvasRenderingContext2D, quad: RoadRibbonQuad, [a, b]: Side, kind: Paving, night: boolean): void {
  const start = (width: number) => extend(quad.edge[a], quad.from, width)
  const end = (width: number) => extend(quad.edge[b], quad.to, width)
  const band = (inner: number, outer: number, color: string) => {
    ctx.fillStyle = color
    fillRoadPolygon(ctx, [start(inner), end(inner), end(outer), start(outer)], quad)
  }
  const { joint, course, lip, trim, overlap, length } = SLAB
  const seam = night ? '#1b2837' : '#766d60'
  const light = night ? '#6e707a' : '#ded1b8'
  band(-overlap, CITY_WALK_WIDTH, MATERIAL[kind][night ? 1 : 0])
  const slab = Math.floor(quad.from.distance / length)
  band(trim, course, PATINA[slab % PATINA.length] ?? PATINA[0])
  band(course, CITY_WALK_WIDTH, PATINA[(slab + 1) % PATINA.length] ?? PATINA[0])
  band(course, course + joint, seam)
  band(CITY_WALK_WIDTH - joint, CITY_WALK_WIDTH, seam)
  band(0, trim, seam)
  band(0, lip, kind === 'city-industrial' ? (night ? '#997443' : '#deb052') : light)
  if (slab === Math.floor(quad.to.distance / length)) return
  ctx.beginPath()
  // The next quad overpaints the trailing edge, so cut joints at the leading edge.
  const inner = start(lip), outer = start(CITY_WALK_WIDTH)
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

function overview(index: ZoneCellIndex, quad: WalkSegment, night: boolean) {
  const pair = sampleEdges(index, quad)
  return SIDES.flatMap(([a, b], i) => {
    const kind = pair[i]
    if (!kind) return []
    const from = quad.edge[a], to = quad.edge[b]
    return [{
      fill: MATERIAL[kind][night ? 1 : 0],
      points: [from, to, extend(to, quad.to, CITY_WALK_WIDTH), extend(from, quad.from, CITY_WALK_WIDTH)],
    }]
  })
}

export function citySidewalks(zones?: SceneryZones) {
  if (!zones?.length) return
  const index = zoneCellIndex(zones)
  const cache = new WeakMap<RoadRibbonQuad, Edges>()
  const edges = (quad: RoadRibbonQuad) => {
    const known = cache.get(quad)
    if (known) return known
    const pair = sampleEdges(index, quad)
    cache.set(quad, pair)
    return pair
  }
  return {
    overview: (quad: WalkSegment, night: boolean) => overview(index, quad, night),
    key: (items: readonly RoadRibbonQuad[]) => JSON.stringify(items.map(edges)),
    paint(ctx: CanvasRenderingContext2D, items: readonly RoadRibbonQuad[], night: boolean, land?: Path2D) {
      ctx.save()
      if (land) ctx.clip(land, 'evenodd')
      for (const quad of items) {
        const pair = edges(quad)
        SIDES.forEach((side, i) => {
          const kind = pair[i]
          if (kind) paintSide(ctx, quad, side, kind, night)
        })
      }
      ctx.restore()
    },
  }
}
