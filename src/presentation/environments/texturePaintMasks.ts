import {
  COVERAGE_BITS, GRASS_MATERIALS, type GrassMaterial, MAX_COVERAGE,
  PAINT_ALPHABET, PAINT_GRID, type TextureChunk, type TexturePaint,
} from '@/domain/track/texturePaint'
import { mixDiffuse } from './groundDiffuseField'

const SIDES = 2
const FILTER_EXTENT = 2
const HALF_SAMPLE = .5
const MASK_SCALE = 2
export const MASK_GRID = PAINT_GRID * MASK_SCALE
export const MASK_PADDING = 1
const MASK_OVERLAP = SIDES * MASK_PADDING
const MASK_SIDE = MASK_GRID + MASK_OVERLAP
const SOURCE_PADDING = 2
const SOURCE_SIDE = PAINT_GRID + SIDES * SOURCE_PADDING
const FIELD_SIDE = SOURCE_SIDE - FILTER_EXTENT
const NEIGHBORHOOD_SIDE = 3
const CENTER = 4
const RGBA = 4
const ALPHA = 3
const OPAQUE = 255
const FILTER_MIDDLE = 2
const ROW_WEIGHT = 1 + FILTER_MIDDLE + 1
const FILTER_SUM = ROW_WEIGHT * ROW_WEIGHT
const RIPPLE = { coarseFrequency: .51, fineFrequency: 1.13, coarseSpread: .135, fineSpread: .065, phase: 2.31 }

interface Neighbor {
  readonly tile: TextureChunk
  readonly dx: number
  readonly dy: number
}

interface MaskAxis {
  readonly edge: number
  readonly index: number
  readonly fraction: number
  readonly ripple: number
}

interface MaskField {
  readonly values: Uint16Array
  readonly image: ImageData
}

function* adjacentTiles(chunk: TextureChunk, paint: TexturePaint): Generator<Neighbor> {
  for (const tile of paint) {
    const dx = tile.x - chunk.x
    const dy = tile.y - chunk.y
    if ((dx === 0 && dy === 0) || Math.abs(dx) > 1 || Math.abs(dy) > 1 || !/[^A]/.test(tile.data)) continue
    yield { tile, dx, dy }
  }
}

function sampleRange(delta: number): readonly [start: number, end: number] {
  if (delta < 0) return [PAINT_GRID - SOURCE_PADDING, PAINT_GRID]
  if (delta > 0) return [0, SOURCE_PADDING]
  return [0, PAINT_GRID]
}

function facingSamples({ tile, dx, dy }: Neighbor): string {
  const [left, right] = sampleRange(dx)
  const [top, bottom] = sampleRange(dy)
  let samples = ''
  for (let y = top; y < bottom; y++) {
    samples += tile.data.slice(y * PAINT_GRID + left, y * PAINT_GRID + right)
  }
  return samples
}

export function textureChunkCacheKey(chunk: TextureChunk, paint: TexturePaint): string {
  const parts = Array<string>(NEIGHBORHOOD_SIDE * NEIGHBORHOOD_SIDE).fill('')
  parts[CENTER] = chunk.data
  for (const neighbor of adjacentTiles(chunk, paint)) {
    parts[CENTER + neighbor.dx + neighbor.dy * NEIGHBORHOOD_SIDE] = facingSamples(neighbor)
  }
  return parts.join(':')
}

function writeSource(planes: Map<GrassMaterial, Uint8Array>, code: number, offset: number): void {
  const material = GRASS_MATERIALS[code >> COVERAGE_BITS]?.id
  const alpha = code & MAX_COVERAGE
  if (material === undefined || alpha === 0) return
  let plane = planes.get(material)
  if (!plane) {
    plane = new Uint8Array(SOURCE_SIDE * SOURCE_SIDE)
    planes.set(material, plane)
  }
  plane[offset] = alpha * (OPAQUE / MAX_COVERAGE)
}

function copySource(planes: Map<GrassMaterial, Uint8Array>, { tile, dx, dy }: Neighbor): void {
  const [left, right] = sampleRange(dx)
  const [top, bottom] = sampleRange(dy)
  const offset = SOURCE_PADDING + dx * PAINT_GRID + (SOURCE_PADDING + dy * PAINT_GRID) * SOURCE_SIDE
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const code = PAINT_ALPHABET.indexOf(tile.data.charAt(y * PAINT_GRID + x))
      if (code > 0) writeSource(planes, code, offset + y * SOURCE_SIDE + x)
    }
  }
}

function filteredRow(source: Uint8Array, start: number): number {
  return (source[start] ?? 0) + FILTER_MIDDLE * (source[start + 1] ?? 0) + (source[start + FILTER_EXTENT] ?? 0)
}

// The binomial filter averages away the stored material dither and keeps a
// fully covered surface opaque. Keep intermediate weights integral until output.
function filterSource(source: Uint8Array): Uint16Array {
  const values = new Uint16Array(FIELD_SIDE * FIELD_SIDE)
  for (let y = 0; y < FIELD_SIDE; y++) {
    for (let x = 0; x < FIELD_SIDE; x++) {
      const start = y * SOURCE_SIDE + x
      values[y * FIELD_SIDE + x] = filteredRow(source, start) +
        FILTER_MIDDLE * filteredRow(source, start + SOURCE_SIDE) +
        filteredRow(source, start + FILTER_EXTENT * SOURCE_SIDE)
    }
  }
  return values
}

function maskAxis(tile: number, phase: number): MaskAxis[] {
  return Array.from({ length: MASK_SIDE }, (_, pixel) => {
    // Both tiles evaluate the same world positions in their shared padding.
    // The ripple stays within the two filtered samples being interpolated.
    const world = tile * MASK_GRID + pixel - MASK_PADDING
    const ripple = RIPPLE.coarseSpread * Math.sin(world * RIPPLE.coarseFrequency + phase) +
      RIPPLE.fineSpread * Math.sin(world * RIPPLE.fineFrequency - phase)
    const source = (pixel - MASK_PADDING + HALF_SAMPLE) / MASK_SCALE + HALF_SAMPLE
    const index = Math.floor(source)
    let edge = 0
    if (pixel < MASK_OVERLAP) edge = -1
    else if (pixel >= MASK_GRID) edge = 1
    return { edge, index, fraction: source - index, ripple }
  })
}

function writeMaskSample(fields: MaskField[], x: MaskAxis, y: MaskAxis, offset: number): void {
  const top = y.index * FIELD_SIDE + x.index
  const bottom = top + FIELD_SIDE
  const fx = x.fraction + y.ripple
  const fy = y.fraction + x.ripple
  let coverage = 0
  let rounded = 0
  for (const { values, image } of fields) {
    const upper = mixDiffuse(values[top] ?? 0, values[top + 1] ?? 0, fx)
    const lower = mixDiffuse(values[bottom] ?? 0, values[bottom + 1] ?? 0, fx)
    coverage += mixDiffuse(upper, lower, fy) / FILTER_SUM
    // Round the cumulative alpha so a mixed surface has the same coverage
    // as its underlying total, including when two materials sum to 255.
    const total = Math.round(coverage)
    image.data[offset] = total - rounded
    rounded = total
  }
}

function hasSeamTiles(occupied: boolean[], dx: number, dy: number): boolean {
  // Fade to zero over the last interval on edges without a render tile.
  // The same four tiles determine both sides of a shared corner.
  return !!(occupied[CENTER + dx] && occupied[CENTER + dy * NEIGHBORHOOD_SIDE] &&
    occupied[CENTER + dx + dy * NEIGHBORHOOD_SIDE])
}

export function coverage(chunk: TextureChunk, paint: TexturePaint): Map<GrassMaterial, ImageData> {
  const source = new Map<GrassMaterial, Uint8Array>()
  const occupied = Array<boolean>(NEIGHBORHOOD_SIDE * NEIGHBORHOOD_SIDE).fill(false)
  copySource(source, { tile: chunk, dx: 0, dy: 0 })
  occupied[CENTER] = true
  for (const neighbor of adjacentTiles(chunk, paint)) {
    copySource(source, neighbor)
    occupied[CENTER + neighbor.dx + neighbor.dy * NEIGHBORHOOD_SIDE] = true
  }

  const masks = new Map<GrassMaterial, ImageData>()
  const fields: MaskField[] = []
  for (const { id } of GRASS_MATERIALS) {
    const samples = source.get(id)
    if (!samples) continue
    const image = new ImageData(MASK_SIDE, MASK_SIDE)
    masks.set(id, image)
    fields.push({ values: filterSource(samples), image })
  }
  if (!fields.length) return masks

  const columns = maskAxis(chunk.x, 0)
  const rows = maskAxis(chunk.y, RIPPLE.phase)
  let offset = ALPHA
  for (const y of rows) {
    for (const x of columns) {
      if (hasSeamTiles(occupied, x.edge, y.edge)) writeMaskSample(fields, x, y, offset)
      offset += RGBA
    }
  }
  return masks
}
