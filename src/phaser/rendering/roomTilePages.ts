import type { WorldBounds } from '@/presentation/environments/groundTexture'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { ZONE_CHUNK_SIZE } from '@/presentation/environments/zoneViewBounds'
import { bakeZoneChunk, type ZoneChunk, type ZoneMotion, ZONE_CHUNK_GUTTER } from './sceneryZoneRendererChunks'
import { roomTileRegions } from './roomTileRegions'
import type { ZoneScene } from './zoneRenderTypes'

export interface PlannedTile {
  chunk: ZoneChunk
  divisor: number
  signature: string
}

interface Tile extends PlannedTile { id: string }
interface Page { tiles: Tile[]; columns: number; rows: number; extent: number; stride: number }
interface PackedTile {
  readonly parts?: readonly PackedTile[]
  readonly layers: ZoneChunk['layers']
  readonly items: ZoneChunk['items']
  readonly key: string
  readonly frame: string
  readonly bounds: WorldBounds
  readonly signature: string
  readonly page: { remaining: number }
}

const EDGES = 2
const MIXED_LAYERS = 2
const PAGE_LIMIT = 2048
// Dense routes use at most half resolution. Avoid a synchronous pixel
// readback on the much larger individual panels of small painted tracks.
const HALF = .5
const MAX_SCAN_EXTENT = ZONE_CHUNK_SIZE * HALF + ZONE_CHUNK_GUTTER * EDGES

// Group only the fixed-size room panels. Irregular, tightly cropped stamps
// stay on the ordinary texture path. Leave the resolution planner in charge.
function groups(plan: Map<string, PlannedTile>) {
  const sizes = new Map<string, Tile[]>()
  for (const [id, tile] of plan) {
    const { left, right, top, bottom } = tile.chunk.bounds
    if (!tile.chunk.scene || right - left !== ZONE_CHUNK_SIZE || bottom - top !== ZONE_CHUNK_SIZE) continue
    const group = `${tile.divisor}:${tile.chunk.layers}`
    const list = sizes.get(group)
    if (list) list.push({ ...tile, id })
    else sizes.set(group, [{ ...tile, id }])
    plan.delete(id)
  }
  return sizes
}

function powerOfTwo(limit: number) {
  const binary = 2
  return binary ** Math.floor(Math.log2(limit))
}

// Fill complete rectangles. No spare slots, extra texels or larger gutters.
// Power-of-two strides keep the same UV scale up to a binary exponent.
function* pages(plan: Map<string, PlannedTile>): Generator<Page> {
  for (const tiles of groups(plan).values()) {
    const first = tiles[0]
    if (!first) continue
    const { divisor } = first
    const depth = first.chunk.layers === 'mixed' ? MIXED_LAYERS : 1
    const extent = Math.round(ZONE_CHUNK_SIZE / divisor) + EDGES * ZONE_CHUNK_GUTTER
    const limit = powerOfTwo(PAGE_LIMIT / extent)
    tiles.sort((a, b) => a.chunk.bounds.top - b.chunk.bounds.top || a.chunk.bounds.left - b.chunk.bounds.left)
    let start = 0
    while (start < tiles.length) {
      const count = Math.min(limit * limit / depth, powerOfTwo(tiles.length - start))
      const columns = powerOfTwo(Math.sqrt(count * depth))
      const end = start + count
      yield { tiles: tiles.slice(start, end), columns, rows: count / columns, extent, stride: extent * depth }
      start = end
    }
  }
}

function* paintPage({ tiles, extent, columns, rows, stride }: Page, motion: ZoneMotion, night: boolean) {
  const { canvas, context } = createArtCanvas(columns * extent, rows * stride)
  for (const [index, { chunk, divisor }] of tiles.entries()) {
    const tile = bakeZoneChunk(chunk, divisor, night, false, motion)
    if (!tile || tile.canvas.width !== extent || tile.canvas.height !== stride) throw new Error('Invalid room tile dimensions')
    context.drawImage(tile.canvas, index % columns * extent, Math.floor(index / columns) * stride)
    // drawImage has copied this private scratch canvas. Drop its backing
    // store before the loader suspends, keeping the atlas itself intact.
    tile.canvas.width = 0
    yield
  }
  return { canvas, pixels: extent <= MAX_SCAN_EXTENT ? context.getImageData(0, 0, canvas.width, canvas.height) : undefined }
}

interface PageTarget {
  scene: ZoneScene
  prefix: string
  bind: (id: string, tile: PackedTile) => void
}

function worldRegion({ chunk, divisor }: Tile, rect: WorldBounds): WorldBounds {
  const { left, top } = chunk.bounds
  return {
    left: left + rect.left * divisor, top: top + rect.top * divisor,
    right: left + rect.right * divisor, bottom: top + rect.bottom * divisor,
  }
}

interface Slot {
  x: number
  y: number
  size: number
  pixels: ImageData | undefined
}

function tileFrames(tile: Tile, slot: Slot, key: string, page: PackedTile['page'], texture: NonNullable<ReturnType<ZoneScene['textures']['create']>>) {
  const { x, size, pixels } = slot
  const parts: PackedTile[] = []
  function layer(y: number, raised: boolean) {
    const regions = roomTileRegions(pixels, x, y, size)
    if (!raised && !regions.length) regions.push({ left: 0, top: 0, right: size, bottom: size })
    for (const rect of regions) {
      const frame = parts.length ? `${tile.id}:${parts.length}` : tile.id
      const width = rect.right - rect.left, height = rect.bottom - rect.top
      if (!texture.add(frame, 0, x + rect.left, y + rect.top, width, height)) throw new Error(`Could not register room tile ${frame}`)
      parts.push({ key, page, frame, bounds: worldRegion(tile, rect), signature: tile.signature,
        items: tile.chunk.items, layers: raised ? 'tall' : undefined })
    }
  }
  layer(slot.y, false)
  if (tile.chunk.layers === 'mixed') layer(slot.y + size + ZONE_CHUNK_GUTTER * EDGES, true)
  const [first, ...rest] = parts
  if (!first) throw new Error('Missing room tile region')
  return rest.length ? { ...first, parts: rest } : first
}

function register(scene: ZoneScene, key: string, sheet: { canvas: HTMLCanvasElement; pixels: ImageData | undefined }, layout: Page) {
  const { tiles, extent, columns, stride } = layout
  const texture = scene.textures.create(key, sheet.canvas)
  if (!texture) throw new Error('Could not register room tile page')
  const size = extent - ZONE_CHUNK_GUTTER * EDGES
  const page = { remaining: tiles.length }
  const frames = new Map<string, PackedTile>()
  try {
    for (const [index, tile] of tiles.entries()) {
      const x = index % columns * extent + ZONE_CHUNK_GUTTER
      const y = Math.floor(index / columns) * stride + ZONE_CHUNK_GUTTER
      frames.set(tile.id, tileFrames(tile, { x, y, size, pixels: sheet.pixels }, key, page, texture))
    }
    return frames
  } catch (error) {
    scene.textures.remove(key)
    throw error
  }
}

/** Finish each page before publishing its frames. A paused race preview
 * can resume between tiles without exposing a partial sheet to Phaser. */
export function* packRoomTiles(plan: Map<string, PlannedTile>, motion: ZoneMotion, night: boolean, target: PageTarget) {
  const { scene, prefix, bind } = target
  let n = 0
  for (const layout of pages(plan)) {
    const sheet = yield* paintPage(layout, motion, night)
    const key = `${prefix}:board:${n++}`
    for (const [id, tile] of register(scene, key, sheet, layout)) bind(id, tile)
    yield
  }
}
