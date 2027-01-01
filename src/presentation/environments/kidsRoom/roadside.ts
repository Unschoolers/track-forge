import { ROAD_GEOMETRY } from '@/domain/config'
import type { RoadPath } from '@/domain/track/roadPathTypes'
import type { Vector2 } from '@/domain/model'
import { zoneCellIndex, type ZoneCellIndex } from '@/domain/track/zoneCellIndex'
import { type SceneryZones, ZONE_CELL_HALF_SIZE, ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import type { RoadRibbonQuad } from '../roadRibbonQuads'
import { fillRoadPolygon } from '../roadShoulder'
import { repeatPattern } from '../terrainBitmapPrimitives'
import { slatShadow } from './bedCavern'
import { roomStrip, ROOM_FINISHES, ROOM_STRIP, type RoomKind, isRoomKind } from './roadsideArt'

const HALF = .5
const CURB = ROAD_GEOMETRY.edgeWidth * HALF
const RIGHT_FROM = 3
const RIGHT_TO = 2
const SIDES = [[0, 1], [RIGHT_FROM, RIGHT_TO]] as const
type Side = (typeof SIDES)[number]
const MAX_REACH = ROOM_STRIP.depth - CURB
export const ROOM_PADDING = Math.ceil(MAX_REACH)
const TWO_CELLS = ZONE_CELL_SIZE + ZONE_CELL_SIZE
const PROBES = [CURB + ZONE_CELL_HALF_SIZE, CURB, CURB + ZONE_CELL_SIZE, CURB + ZONE_CELL_SIZE + ZONE_CELL_HALF_SIZE,
  CURB + TWO_CELLS, CURB + TWO_CELLS + ZONE_CELL_HALF_SIZE, CURB - ZONE_CELL_HALF_SIZE, ZONE_CELL_HALF_SIZE, 0]
const MIN_LENGTH = .001
const FEATHER = .42

interface Band {
  readonly kind: RoomKind
  readonly side: Side
  readonly opacity: number
}

/** Prefer the builder's nearest roadside stroke. A stroke painted down
 * the centre is shared only where neither verge has its own treatment. */
function sampleSide(index: ZoneCellIndex, quad: RoadRibbonQuad, side: Side): Band | undefined {
  const x = (quad.from.x + quad.to.x) * HALF
  const y = (quad.from.y + quad.to.y) * HALF
  const nx = ((quad.edge[side[0]].x + quad.edge[side[1]].x) * HALF - x) / CURB
  const ny = ((quad.edge[side[0]].y + quad.edge[side[1]].y) * HALF - y) / CURB
  const at = (across: number, along: number) => index.kindAt(
    Math.floor((x + nx * across - ny * along) / ZONE_CELL_SIZE),
    Math.floor((y + ny * across + nx * along) / ZONE_CELL_SIZE))
  for (const across of PROBES) {
    const kind = at(across, 0)
    if (!isRoomKind(kind)) continue
    const before = at(across, -ZONE_CELL_HALF_SIZE)
    const after = at(across, ZONE_CELL_HALF_SIZE)
    return { kind, side, opacity: before && after ? 1 : 1 - FEATHER }
  }
}

export function roomBands(index: ZoneCellIndex, quad: RoadRibbonQuad): readonly Band[] {
  if (quad.from.structure !== 'surface' || quad.to.structure !== 'surface') return []
  const bands: Band[] = []
  for (const side of SIDES) {
    const band = sampleSide(index, quad, side)
    if (band) bands.push(band)
  }
  return bands
}

function across(center: Vector2, edge: Vector2, distance: number): Vector2 {
  return { x: center.x + (edge.x - center.x) * distance / CURB, y: center.y + (edge.y - center.y) * distance / CURB }
}

// Anchor motifs to the offset curve rather than the tile. Match both ends of
// each short segment at the rail centre, including the last closed-loop join.
function project(quad: RoadRibbonQuad, side: Side, repeat: number, mirror: boolean): DOMMatrix2DInit | undefined {
  const { from, to, edge } = quad
  const distance = to.distance - from.distance
  if (distance < MIN_LENGTH) return
  const start = across(from, edge[side[0]], ROOM_STRIP.axis)
  const end = across(to, edge[side[1]], ROOM_STRIP.axis)
  const tx = (end.x - start.x) / distance, ty = (end.y - start.y) / distance
  const nx = (start.x - from.x + end.x - to.x) * HALF / ROOM_STRIP.axis
  const ny = (start.y - from.y + end.y - to.y) * HALF / ROOM_STRIP.axis
  if (tx * (to.x - from.x) + ty * (to.y - from.y) < MIN_LENGTH) return
  const along = repeat / ROOM_STRIP.length / ROOM_STRIP.density
  const phase = from.distance % repeat + distance * HALF
  const scale = (mirror ? -MIRROR.scale : 1) / ROOM_STRIP.density
  const offset = mirror ? MIRROR.edge + ROOM_STRIP.inside * MIRROR.scale : 0
  return {
    a: tx * along, b: ty * along, c: nx * scale, d: ny * scale,
    e: (from.x + to.x) * HALF - tx * phase + nx * offset,
    f: (from.y + to.y) * HALF - ty * phase + ny * offset,
  }
}

// Fold the same curb artwork inward, stopping short of the center dashes.
const MIRROR = { edge: ROAD_GEOMETRY.surfaceWidth * HALF, scale: .4, opacity: .78 }
function paintBand(ctx: CanvasRenderingContext2D, quad: RoadRibbonQuad, band: Band, pattern: CanvasPattern,
  { repeat, mirror }: { repeat: number; mirror: boolean }): void {
  const { from, to, edge } = quad
  const { side, opacity } = band
  const transform = project(quad, side, repeat, mirror)
  if (!transform) return
  pattern.setTransform(transform)
  ctx.fillStyle = pattern
  ctx.globalAlpha = mirror ? opacity * MIRROR.opacity : opacity
  const near = mirror ? MIRROR.edge : ROOM_STRIP.inside
  const far = mirror ? near - (ROOM_STRIP.depth - ROOM_STRIP.inside) * MIRROR.scale : ROOM_STRIP.depth
  const start = across(from, edge[side[0]], far)
  const end = across(to, edge[side[1]], far)
  const innerStart = across(from, edge[side[0]], near)
  const innerEnd = across(to, edge[side[1]], near)
  fillRoadPolygon(ctx, [innerStart, innerEnd, end, start], quad)
}

// Batch the transparent tint across the whole lane. Drawing it separately
// for each overlapping quad leaves dark seams at every ribbon sample.
function appendLane(lanes: Map<string, Path2D>, { from, to, edge }: RoadRibbonQuad, { kind, side }: Band): void {
  const color = ROOM_FINISHES[kind].tint
  const lane = lanes.get(color) ?? new Path2D()
  lanes.set(color, lane)
  const [a, b] = side
  lane.moveTo(from.x, from.y)
  if (a === 0) {
    lane.lineTo(to.x, to.y)
    lane.lineTo(edge[b].x, edge[b].y)
    lane.lineTo(edge[a].x, edge[a].y)
  } else {
    lane.lineTo(edge[a].x, edge[a].y)
    lane.lineTo(edge[b].x, edge[b].y)
    lane.lineTo(to.x, to.y)
  }
  lane.closePath()
}

/** A paint pass belongs to a single immutable zone layer. No cell lookups,
 * artwork creation or extra sprites in the race frame loop. */
export function roomRoadside(zones: SceneryZones | undefined, night: boolean, path: RoadPath) {
  if (!zones?.length) return
  const { totalLength, closed } = path
  const repeat = closed && totalLength > 0
    ? totalLength / Math.max(1, Math.round(totalLength / ROOM_STRIP.length)) : ROOM_STRIP.length
  const surface = { repeat, mirror: false }
  const index = zoneCellIndex(zones)
  const sampled = new WeakMap<RoadRibbonQuad, readonly Band[]>()
  const bands = (quad: RoadRibbonQuad) => {
    let cached = sampled.get(quad)
    if (!cached) {
      cached = roomBands(index, quad)
      sampled.set(quad, cached)
    }
    return cached
  }
  let shade: CanvasPattern | undefined
  const patterns = new Map<RoomKind, CanvasPattern>()
  const pattern = (ctx: CanvasRenderingContext2D, kind: RoomKind) => {
    let cached = patterns.get(kind)
    if (!cached) {
      cached = repeatPattern(ctx, roomStrip(kind, night))
      patterns.set(kind, cached)
    }
    return cached
  }
  return {
    reflections(items: readonly RoadRibbonQuad[]) {
      const street = (quad: RoadRibbonQuad) => quad.surface === 'street' && bands(quad).length > 0
      if (!items.some(street)) return
      const reflection = { repeat, mirror: true }
      return (ctx: CanvasRenderingContext2D) => {
        ctx.save()
        for (const quad of items) {
          if (!street(quad)) continue
          for (const band of bands(quad)) paintBand(ctx, quad, band, pattern(ctx, band.kind), reflection)
        }
        ctx.restore()
      }
    },
    key: (items: readonly RoadRibbonQuad[]) => JSON.stringify([repeat, items.map(bands)]),
    paint(ctx: CanvasRenderingContext2D, items: readonly RoadRibbonQuad[], land?: Path2D) {
      ctx.save()
      if (land) ctx.clip(land, 'evenodd')
      // The existing road's opacity admits the local light and material.
      // Keep the grip cues, grades, stitches and centre markings above it.
      ctx.globalCompositeOperation = 'destination-over'
      const lanes = new Map<string, Path2D>()
      for (const quad of items) {
        for (const band of bands(quad)) {
          paintBand(ctx, quad, band, pattern(ctx, band.kind), surface)
          appendLane(lanes, quad, band)
        }
      }
      ctx.globalAlpha = 1
      for (const [color, path] of lanes) {
        ctx.fillStyle = color
        ctx.fill(path)
      }
      const underBed = lanes.get(ROOM_FINISHES['kids-bedtime'].tint)
      if (underBed) {
        shade ??= slatShadow(ctx)
        ctx.globalCompositeOperation = 'source-atop'
        ctx.fillStyle = shade
        ctx.fill(underBed)
      }
      ctx.restore()
    },
  }
}
