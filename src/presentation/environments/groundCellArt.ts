import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { groundFrame } from './daylightArt'
import { getEnvironmentTileImage } from './environmentTileImage'
import { GRASS_TILE_PADDING } from './grassTileImage'
import { GROUND_TILE_SIZE, GROUND_TILE_VARIANTS, groundTileVariant } from './groundTexture'
import { createArtCanvas } from './meadowBitmapArt'
import { paintWetGround } from './wetGroundArt'

const SIDES = 2
const NEIGHBOR_RADIUS = 1
const NEIGHBOR_WIDTH = NEIGHBOR_RADIUS * SIDES + 1
const PADDED_SIZE = GROUND_TILE_SIZE + GRASS_TILE_PADDING * SIDES

interface GroundCellArt {
  readonly cells: readonly HTMLCanvasElement[]
  index(x: number, y: number): number
}

function sourceTile(variant: number, night: boolean, overlayOnly: boolean, wet: boolean, environment: TrackEnvironmentId): HTMLCanvasElement {
  const art = getEnvironmentTileImage(environment, variant, night, overlayOnly)
  if (!wet) return art
  const { canvas, context } = createArtCanvas(PADDED_SIZE)
  context.drawImage(art, 0, 0)
  paintWetGround(context, { environment, variant, night, left: GRASS_TILE_PADDING, top: GRASS_TILE_PADDING })
  return canvas
}

function neighborhood(x: number, y: number, night: boolean): number[] {
  const frames: number[] = []
  for (let row = y - NEIGHBOR_RADIUS; row <= y + NEIGHBOR_RADIUS; row++) {
    for (let column = x - NEIGHBOR_RADIUS; column <= x + NEIGHBOR_RADIUS; column++) {
      frames.push(groundFrame({ x: column, y: row, variant: groundTileVariant(column, row) }, night))
    }
  }
  return frames
}

function bakeCell(sources: readonly HTMLCanvasElement[], frames: readonly number[]): HTMLCanvasElement {
  const { canvas, context } = createArtCanvas(GROUND_TILE_SIZE)
  for (const [index, variant] of frames.entries()) {
    const source = sources[variant]
    if (!source) throw new Error(`Missing Meadow ground variant ${variant}`)
    const x = ((index % NEIGHBOR_WIDTH) - NEIGHBOR_RADIUS) * GROUND_TILE_SIZE - GRASS_TILE_PADDING
    const y = (Math.floor(index / NEIGHBOR_WIDTH) - NEIGHBOR_RADIUS) * GROUND_TILE_SIZE - GRASS_TILE_PADDING
    context.drawImage(source, x, y)
  }
  return canvas
}

function wrapPhase(coordinate: number): number {
  return ((coordinate % GROUND_TILE_VARIANTS) + GROUND_TILE_VARIANTS) % GROUND_TILE_VARIANTS
}

/** Clip the padded row-major Meadow artwork to each cell so paint can be
 * composited over every overlapping decoration before binding the sprite. */
export function createGroundCellArt(night: boolean, overlayOnly: boolean, wet: boolean, environment: TrackEnvironmentId = 'grass'): GroundCellArt {
  const sources = Array.from({ length: GROUND_TILE_VARIANTS }, (_, variant) => sourceTile(variant, night, overlayOnly, wet, environment))
  const cells: HTMLCanvasElement[] = []
  const uniqueFrames = new Map<string, number>()
  // The night hash only uses the low three coordinate bits. Day's 4×2 field
  // also repeats inside this 8×8 lookup, and shares equivalent neighborhoods.
  const phases = Array.from({ length: GROUND_TILE_VARIANTS * GROUND_TILE_VARIANTS }, (_, phase) => {
    const frames = neighborhood(phase % GROUND_TILE_VARIANTS, Math.floor(phase / GROUND_TILE_VARIANTS), night)
    const signature = frames.join(':')
    const existing = uniqueFrames.get(signature)
    if (existing !== undefined) return existing
    const index = cells.length
    cells.push(bakeCell(sources, frames))
    uniqueFrames.set(signature, index)
    return index
  })
  return {
    cells,
    index(x, y) {
      const frame = phases[wrapPhase(x) + wrapPhase(y) * GROUND_TILE_VARIANTS]
      if (frame === undefined) throw new RangeError('Invalid Meadow ground cell coordinates')
      return frame
    },
  }
}
