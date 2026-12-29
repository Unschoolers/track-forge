import { ZONE_CELL_SIZE, type ZoneCell } from '@/domain/track/sceneryZones'
import type { Vector2 } from '@/domain/geometry/vector2'
import { DISTRICT_COUNTS, type DistrictFeature } from './districtCatalog'
import { STREET_JOIN_REACH } from './streetFrontages'
import { ZonePointIndex } from './zonePlacementConstraints'
import type { StreetSection, ZoneItem } from './zoneItem'

// Reject the next row, missing addresses and neighbors across a tight hairpin.
const GRID_HALF = 55
// Continuous cargo yards can fan out to 45 degrees around the outside of a bend.
const YARD_JOIN = { lateral: .41, heading: Math.SQRT1_2 }
const JOIN = { lateral: .34, heading: .78, half: .5, unit: 100, tangent: .125, rim: 50, extent: 73 }

// The authored cell fixes straight back-street edges. Compensate for jitter
// so the sidewalk stays level between neighboring lots.
export function gridPavement(item: ZoneItem, cell: ZoneCell, period: number): ZoneItem {
  if (item.angle !== 0) return item
  const scale = JOIN.unit / item.size
  const half = period * ZONE_CELL_SIZE * JOIN.half
  const x = (cell.x + JOIN.half) * ZONE_CELL_SIZE - item.x
  const y = (cell.y + JOIN.half) * ZONE_CELL_SIZE - item.y
  const grid = { x: x * scale, y: y * scale, span: half * scale, period }
  return { ...item, frontage: { grid } }
}

function section(a: ZoneItem, b: ZoneItem): StreetSection | undefined {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length = Math.hypot(dx, dy)
  if (!length || length > STREET_JOIN_REACH) return
  const x = dx * Math.cos(a.angle) + dy * Math.sin(a.angle)
  const y = dy * Math.cos(a.angle) - dx * Math.sin(a.angle)
  const cos = Math.cos(b.angle - a.angle)
  const sin = Math.sin(b.angle - a.angle)
  const constraints = a.feature === 'freight-block' && b.feature === 'freight-block' ? YARD_JOIN : JOIN
  if (Math.abs(y) > length * constraints.lateral || cos < constraints.heading) return
  // Midpoint of the cubic between centers with the street tangent at each end.
  const handle = Math.sign(x) * length * JOIN.tangent
  const local = JOIN.unit / a.size
  const scale = (a.size + b.size) * JOIN.half / (a.size * Math.hypot(1 + cos, sin))
  const join = {
    x: local * (x * JOIN.half + handle * (1 - cos)),
    y: local * (y * JOIN.half - handle * sin),
    nx: -sin * scale,
    ny: (1 + cos) * scale,
  }
  const limit = Math.max(Math.abs(join.x) + JOIN.rim * Math.abs(join.nx), Math.abs(join.y) + JOIN.rim * join.ny)
  return limit <= JOIN.extent ? join : undefined
}

type DistrictBlock = ZoneItem & { readonly feature: DistrictFeature }

function isDistrictBlock(item: ZoneItem): item is DistrictBlock {
  return Object.hasOwn(DISTRICT_COUNTS, item.feature)
}

function gridCell(value: number): number {
  return Math.floor(value / ZONE_CELL_SIZE)
}

function gridNeighbor(blocks: ZonePointIndex<DistrictBlock>, column: number, row: number): DistrictFeature | undefined {
  const half = ZONE_CELL_SIZE * JOIN.half
  const center = { x: column * ZONE_CELL_SIZE + half, y: row * ZONE_CELL_SIZE + half }
  for (const other of blocks.nearby(center, half)) {
    if (other.frontage?.grid && gridCell(other.x) === column && gridCell(other.y) === row) return other.feature
  }
}

function joinGrid(item: DistrictBlock, period: number, blocks: ZonePointIndex<DistrictBlock>): ZoneItem {
  const column = gridCell(item.x)
  const row = gridCell(item.y)
  const leftNeighbor = gridNeighbor(blocks, column - period, row)
  const rightNeighbor = gridNeighbor(blocks, column + period, row)
  if (!leftNeighbor && !rightNeighbor) return item
  return { ...item, frontage: { ...item.frontage, ...(leftNeighbor && { leftNeighbor }), ...(rightNeighbor && { rightNeighbor }) } }
}

interface RoadEnd {
  readonly neighbor: DistrictBlock
  readonly section: StreetSection
}

interface RoadEnds {
  left?: RoadEnd
  right?: RoadEnd
}

function roadEnds(item: DistrictBlock, blocks: ZonePointIndex<DistrictBlock>): RoadEnds {
  const ends: RoadEnds = {}
  for (const other of blocks.nearby(item, STREET_JOIN_REACH)) {
    if (other === item || other.frontage?.grid) continue
    const end = section(item, other)
    if (!end || !section(other, item)) continue
    const side = end.x < 0 ? 'left' : 'right'
    const previous = ends[side]
    if (!previous || Math.abs(end.x) < Math.abs(previous.section.x)) ends[side] = { neighbor: other, section: end }
  }
  return ends
}

function reciprocalEnd(item: DistrictBlock, end: RoadEnd | undefined, lookup: (item: DistrictBlock) => RoadEnds): RoadEnd | undefined {
  if (!end) return
  const { left, right } = lookup(end.neighbor)
  return left?.neighbor === item || right?.neighbor === item ? end : undefined
}

/** Use surviving neighbors outside the visible window too. Removed addresses
 * and gaps in density must leave real street ends. */
export function joinCityPavements(items: ZoneItem[], winners: readonly { item: ZoneItem }[]): ZoneItem[] {
  const blocks = new ZonePointIndex<DistrictBlock>()
  for (const { item } of winners) {
    if (isDistrictBlock(item)) blocks.add(item)
  }
  const cache = new WeakMap<DistrictBlock, RoadEnds>()
  const lookup = (item: DistrictBlock) => {
    const cached = cache.get(item)
    if (cached) return cached
    const ends = roadEnds(item, blocks)
    cache.set(item, ends)
    return ends
  }
  return items.map(item => {
    if (!isDistrictBlock(item)) return item
    const grid = item.frontage?.grid
    if (grid) return joinGrid(item, grid.period, blocks)
    const ends = lookup(item)
    const left = reciprocalEnd(item, ends.left, lookup)
    const right = reciprocalEnd(item, ends.right, lookup)
    if (!left && !right) return item
    const frontage = {
      ...(left && { left: left.section, leftNeighbor: left.neighbor.feature }),
      ...(right && { right: right.section, rightNeighbor: right.neighbor.feature }),
    }
    return { ...item, frontage }
  })
}

const FREE_END = 49
const HERMITE = { cubic: 3, quadratic: 2 }

/** Lateral progress runs from -1 at the left edge to 1 at the right.
 * Meet the neighbor at the identical position, depth and tangent, even
 * when the two facades have different scales. */
export function pavementPoint(item: ZoneItem, progress: number, depth: number): Vector2 {
  const grid = item.frontage?.grid
  if (grid) return { x: grid.x + progress * grid.span, y: grid.y + depth * grid.span / GRID_HALF }
  const end = progress < 0 ? item.frontage?.left : item.frontage?.right
  if (!end) {
    const turn = progress * (item.bend ?? 0)
    if (!turn) return { x: progress * FREE_END, y: depth }
    const radius = FREE_END * progress / turn - depth
    return { x: radius * Math.sin(turn), y: depth + radius * (1 - Math.cos(turn)) }
  }
  const t = Math.abs(progress)
  const span = end.x + depth * end.nx
  const rise = end.y + depth * end.ny - depth
  const slope = -end.nx / end.ny
  const lift = (HERMITE.cubic - HERMITE.quadratic * t) * rise + (t - 1) * span * slope
  return { x: span * t, y: depth + t * t * lift }
}
