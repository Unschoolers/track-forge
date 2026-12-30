import { roomActions, type RoomAction, type RoomObstacles } from './roomActions'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { RoadPath } from '@/domain/track/roadPathTypes'
import { zoneCellIndex, type ZoneCellIndex } from '@/domain/track/zoneCellIndex'
import { MAX_ZONE_DENSITY, ZONE_CELL_SIZE, zoneCellKey, type SceneryZones, type ZoneCell, type ZoneKind } from '@/domain/track/sceneryZones'
import { createGroundTileRandom, type WorldBounds } from '../groundTexture'
import { ZONE_CHUNK_SIZE } from '../zoneViewBounds'
import { createArtCanvas } from '../meadowBitmapArt'
import { repeatPattern } from '../terrainBitmapPrimitives'
import { isRoomKind, ROOM_FINISHES, type RoomKind } from './roadsideArt'
import { drawBlockStreets } from './blockStreets'
import { drawRailYard } from './railYard'
import { drawFortCamp } from './fortCamp'
import { drawWashHouse } from './washHouse'
import { drawWorktop } from './worktop'
import { drawStadium } from './stadium'
import { FLOOR_PLAN, PANEL } from './floorPlan'
import { drawBedCavern } from './bedCavern'

const SCENES = {
  'kids-laundry': drawWashHouse,
  'kids-cozy': drawFortCamp,
  'kids-bricks': drawBlockStreets,
  'kids-crafts': drawWorktop,
  'kids-toys': drawRailYard,
  'kids-bedtime': drawBedCavern,
  spectators: drawStadium,
} satisfies Record<RoomKind, (ctx: CanvasRenderingContext2D, night: boolean) => void>

const MATERIAL = { grain: 4800, seed: 1513 }
const CORNER = 13
const CELLS = ZONE_CHUNK_SIZE / ZONE_CELL_SIZE
const SHORE = 22
const SHOULDER = [{ width: 184, alpha: .28 }, { width: 168, alpha: .62 }, { width: 152, alpha: 1 }]
const GRAIN_PAIR = 2
const DENSITY_THRESHOLD = .75
const INK = { faint: .28, full: .96, solidAt: MAX_ZONE_DENSITY * DENSITY_THRESHOLD }

export interface SceneTile {
  readonly bounds: WorldBounds
  readonly signature: string
  paint(ctx: CanvasRenderingContext2D, night: boolean, moving?: boolean): void
}

export interface SceneTiles {
  (window?: WorldBounds, allowed?: ReadonlyMap<string, number>): ReadonlyMap<string, SceneTile>
  actions?(window?: WorldBounds): RoomAction[]
}

// A brush edit replaces a layer instance. Keep only the last lighting
// state of each reusable panel, independent of the authored track.
const panels = new Map<RoomKind, { night: boolean; moving: boolean; pattern: CanvasPattern }>()

function panel(ctx: CanvasRenderingContext2D, kind: RoomKind, night: boolean, moving: boolean): CanvasPattern {
  const cached = panels.get(kind)
  if (cached?.night === night && cached.moving === moving) return cached.pattern
  const { canvas, context } = createArtCanvas(PANEL.width, PANEL.height)
  context.save()
  SCENES[kind](context, night, moving)
  context.restore()
  const random = createGroundTileRandom(PANEL.width, MATERIAL.seed)
  for (let i = 0; i < MATERIAL.grain; i++) {
    context.fillStyle = i % GRAIN_PAIR ? '#fff5cd18' : '#2015361a'
    context.fillRect(random() * PANEL.width, random() * PANEL.height, 1, 1)
  }
  const { scale, x, y } = FLOOR_PLAN[kind]
  const pattern = repeatPattern(ctx, canvas)
  pattern.setTransform({ a: scale, d: scale, e: x, f: y })
  panels.set(kind, { night, moving, pattern })
  return pattern
}

function traceRoad(mask: Path2D, { points, closed }: RoadPath): void {
  const first = points[0]
  if (!first) return
  mask.moveTo(first.x, first.y)
  for (const point of points) mask.lineTo(point.x, point.y)
  if (closed) mask.closePath()
}

// Punch out the actual centre lines, including branches and bridge decks.
// The road renderer already owns the illuminated verge inside this boundary.
function clearance({ path }: TrackGeometry) {
  const road = new Path2D()
  traceRoad(road, path)
  for (const split of path.splits ?? []) traceRoad(road, split.path)
  const terrain = new Path2D()
  for (const { points } of path.terrainSurface.contours) {
    const first = points[0]
    if (!first) continue
    terrain.moveTo(first.x, first.y)
    for (const point of points) terrain.lineTo(point.x, point.y)
    terrain.closePath()
  }
  return (ctx: CanvasRenderingContext2D) => {
    ctx.globalCompositeOperation = 'destination-out'
    ctx.lineJoin = ctx.lineCap = 'round'
    ctx.strokeStyle = ctx.fillStyle = '#000'
    for (const { width, alpha } of SHOULDER) {
      ctx.lineWidth = width
      ctx.globalAlpha = alpha
      ctx.stroke(road)
    }
    ctx.lineWidth = SHORE
    ctx.fill(terrain, 'evenodd')
    ctx.stroke(terrain)
  }
}

function sharesRoomEdge(neighbor: ZoneKind | undefined, kind: ZoneKind): boolean {
  return isRoomKind(neighbor) && neighbor !== kind
}

function perimeter(index: ZoneCellIndex, { x, y, kind }: ZoneCell, trim: Path2D, join: Path2D): number[] {
  const left = !isRoomKind(index.kindAt(x - 1, y))
  const next = index.kindAt(x + 1, y)
  const right = !isRoomKind(next)
  const top = !isRoomKind(index.kindAt(x, y - 1))
  const below = index.kindAt(x, y + 1)
  const bottom = !isRoomKind(below)
  const x0 = x * ZONE_CELL_SIZE, x1 = x0 + ZONE_CELL_SIZE
  const y0 = y * ZONE_CELL_SIZE, y1 = y0 + ZONE_CELL_SIZE
  if (left) { trim.moveTo(x0, y0); trim.lineTo(x0, y1) }
  if (right) { trim.moveTo(x1, y0); trim.lineTo(x1, y1) }
  if (top) { trim.moveTo(x0, y0); trim.lineTo(x1, y0) }
  if (bottom) { trim.moveTo(x0, y1); trim.lineTo(x1, y1) }
  if (sharesRoomEdge(next, kind)) { join.moveTo(x1, y0); join.lineTo(x1, y1) }
  if (sharesRoomEdge(below, kind)) { join.moveTo(x0, y1); join.lineTo(x1, y1) }
  return [left && top, top && right, right && bottom, bottom && left].map(round => round ? CORNER : 0)
}

interface Area {
  readonly kind: RoomKind
  readonly opacity: number
  readonly path: Path2D
  readonly trim: Path2D
}

const BINDING = { shade: 26, trim: 14, stitch: 7, seam: 3, thread: 8, gap: 8 }
function paintArea(ctx: CanvasRenderingContext2D, { kind, opacity, path, trim }: Area, night: boolean, moving: boolean): void {
  ctx.save()
  ctx.globalAlpha = opacity
  ctx.fillStyle = panel(ctx, kind, night, moving)
  ctx.fill(path)
  ctx.clip(path)
  ctx.strokeStyle = '#150e3090'
  ctx.lineWidth = BINDING.shade
  ctx.stroke(trim)
  ctx.strokeStyle = ROOM_FINISHES[kind].base
  ctx.lineWidth = BINDING.trim
  ctx.stroke(trim)
  ctx.lineWidth = BINDING.stitch
  ctx.strokeStyle = '#fff1c983'
  ctx.setLineDash([BINDING.thread, BINDING.gap])
  ctx.stroke(trim)
  ctx.setLineDash([])
  ctx.strokeStyle = '#1f172b'
  ctx.lineWidth = BINDING.seam
  ctx.stroke(trim)
  ctx.restore()
}

function roomAreas(index: ZoneCellIndex, bounds: WorldBounds, join: Path2D): Area[] {
  const areas = new Map<string, Area>()
  for (const cell of index.inBounds(bounds)) {
    const { kind, density, x, y } = cell
    if (!isRoomKind(kind)) continue
    const opacity = INK.faint + (INK.full - INK.faint) * Math.min(1, density / INK.solidAt)
    const key = kind + opacity
    const area = areas.get(key) ?? { kind, opacity, path: new Path2D(), trim: new Path2D() }
    area.path.roundRect(x * ZONE_CELL_SIZE, y * ZONE_CELL_SIZE, ZONE_CELL_SIZE, ZONE_CELL_SIZE, perimeter(index, cell, area.trim, join))
    areas.set(key, area)
  }
  return [...areas.values()]
}

const JOINS = [
  { width: 13, day: '#79668726', night: '#535a7c24' },
  { width: 8, day: '#b399ab48', night: '#65587548' },
  { width: 2, day: '#e4ced287', night: '#b5a0c674' },
]

function stitchScenes(ctx: CanvasRenderingContext2D, join: Path2D, night: boolean): void {
  ctx.lineCap = 'round'
  for (const { width, day, night: dusk } of JOINS) {
    ctx.lineWidth = width
    ctx.strokeStyle = night ? dusk : day
    ctx.stroke(join)
  }
}

function expanded(bounds: WorldBounds): WorldBounds {
  return { left: bounds.left - ZONE_CELL_SIZE, top: bounds.top - ZONE_CELL_SIZE, right: bounds.right, bottom: bounds.bottom }
}

const revisions = new WeakMap<TrackGeometry, number>()
let revision = 0

/** Scene masks share the static scenery budget. Every tile includes its
 * neighbors for the texture gutter and for corners straddling tile edges. */
export function roomScenes(zones: SceneryZones, geometry: TrackGeometry, obstacles?: RoomObstacles): SceneTiles {
  const index = zoneCellIndex(zones)
  const version = revisions.get(geometry) ?? ++revision
  revisions.set(geometry, version)
  let clear: ReturnType<typeof clearance> | undefined
  function tile(bounds: WorldBounds): SceneTile {
    const region = expanded(bounds)
    const signature = [version, ...Array.from(index.inBounds(region), c => `${c.x},${c.y},${c.kind},${c.density}`)].join('|')
    return {
      bounds, signature,
      paint(ctx, night, moving = false) {
        ctx.save()
        const join = new Path2D()
        for (const area of roomAreas(index, region, join)) paintArea(ctx, area, night, moving)
        stitchScenes(ctx, join, night)
        clear ??= clearance(geometry)
        clear(ctx)
        ctx.restore()
      },
    }
  }
  const tilesFor: SceneTiles = (window, allowed) => {
    const tiles = new Map<string, SceneTile>()
    for (const cell of window ? index.inBounds(window) : index.cells) {
      if (!isRoomKind(cell.kind)) continue
      const x = Math.floor(cell.x / CELLS), y = Math.floor(cell.y / CELLS)
      const id = zoneCellKey(x, y)
      if (tiles.has(id) || (allowed && !allowed.has(id))) continue
      const left = x * ZONE_CHUNK_SIZE, top = y * ZONE_CHUNK_SIZE
      if (window && (left >= window.right || top >= window.bottom)) continue
      tiles.set(id, tile({ left, top, right: left + ZONE_CHUNK_SIZE, bottom: top + ZONE_CHUNK_SIZE }))
    }
    return tiles
  }
  tilesFor.actions = window => roomActions(index, geometry, obstacles, window)
  return tilesFor
}
