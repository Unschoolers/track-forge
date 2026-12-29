import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import {
  COVERAGE_BITS, GRASS_MATERIALS, type GrassMaterial, MAX_COVERAGE,
  PAINT_ALPHABET, PAINT_GRID, type TextureChunk, type TexturePaint,
} from '@/domain/track/texturePaint'
import { mixDiffuse, smoothDiffuse } from './groundDiffuseField'

const SIDES = 2
const FILTER_EXTENT = 2
const HALF_SAMPLE = .5
const MASK_SCALE = 2
export const MASK_GRID = PAINT_GRID * MASK_SCALE
export const MASK_PADDING = 1
const MASK_SIDE = MASK_GRID + SIDES * MASK_PADDING
const MASK_BLOCKS = MASK_SIDE / MASK_SCALE
const SOURCE_PADDING = 2
const SOURCE_SIDE = PAINT_GRID + SIDES * SOURCE_PADDING
const FILTERED_SIDE = SOURCE_SIDE - FILTER_EXTENT
const NEIGHBORHOOD_SIDE = 3
const CENTER = 4
const RGBA = 4
const ALPHA = 3
const MASK_STRIDE = MASK_SIDE * RGBA
const OPAQUE = 255
const FILTER_MIDDLE = 2
// The Desert averages the same three samples with equal weights. This makes
// the leading and trailing slopes shallower while retaining the same gutter.
const DESERT_FILTER_MIDDLE = 1
const ALPHA_STEP = filterAlphaStep(FILTER_MIDDLE)
const DESERT_ALPHA_STEP = filterAlphaStep(DESERT_FILTER_MIDDLE)
const MATERIAL_BITS = 8
const FEATHER = {
  broad: { step: 16, weight: .69, salt: 0x3c6ef372 },
  fine: { step: 4, weight: .31, salt: 0x9e3779b9 },
  // Keep each displacement inside the two filtered samples it blends.
  amplitude: .247,
} as const
const NOISE_WEIGHTS = 16
const NOISE_BITS = 16
const NOISE_MASK = (1 << NOISE_BITS) - 1
const NOISE_AREA = NOISE_WEIGHTS * NOISE_WEIGHTS
const NOISE_MID = OPAQUE * NOISE_AREA * HALF_SAMPLE
const COORDINATE_HASH = { x: 0x45d9f3b, y: 0x119de1f3, mix: 0x27d4eb2d }
const ASCII_RANGE = 128
const NOISE_STEP = FEATHER.amplitude / NOISE_MID

interface Neighbor {
  readonly tile: TextureChunk
  readonly dx: number
  readonly dy: number
}

interface MaskAxis {
  readonly edge: number
  readonly index: number
  readonly noise: NoiseAxis
}

interface NoiseAxis {
  readonly index: number
  readonly weight: number
}

interface MaskLayer {
  readonly shift: number
  readonly alpha: Uint8ClampedArray
}

interface NoiseGrid {
  readonly values: Uint32Array
  readonly stride: number
}

interface MaskField {
  readonly values: Uint32Array
  readonly layers: readonly MaskLayer[]
  readonly noise: NoiseGrid
  readonly alphaStep: number
}

function filterAlphaStep(middle: number): number {
  const rowWeight = 1 + middle + 1
  return OPAQUE / (MAX_COVERAGE * rowWeight * rowWeight)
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

// A channel fits in one byte even after the whole binomial kernel (15 * 16).
// This lets the same integer operations filter all three brush materials.
const packedSamples = new Uint32Array(ASCII_RANGE)
for (const { id } of GRASS_MATERIALS) {
  for (let alpha = 1; alpha <= MAX_COVERAGE; alpha++) {
    const char = PAINT_ALPHABET.charCodeAt((id << COVERAGE_BITS) + alpha)
    packedSamples[char] = alpha << (id * MATERIAL_BITS)
  }
}

function copySource(values: Uint32Array, { tile, dx, dy }: Neighbor): number {
  const [left, right] = sampleRange(dx)
  const [top, bottom] = sampleRange(dy)
  const offset = SOURCE_PADDING + dx * PAINT_GRID + (SOURCE_PADDING + dy * PAINT_GRID) * SOURCE_SIDE
  let materials = 0
  for (let y = top; y < bottom; y++) {
    const start = y * PAINT_GRID
    const target = offset + y * SOURCE_SIDE
    for (let x = left; x < right; x++) {
      const sample = packedSamples[tile.data.charCodeAt(start + x)] ?? 0
      values[target + x] = sample
      materials |= sample
    }
  }
  return materials
}

function filteredLine(values: Uint32Array, start: number, step: number, middle: number): number {
  return (values[start] ?? 0) + middle * (values[start + step] ?? 0) + (values[start + FILTER_EXTENT * step] ?? 0)
}

// Filter the stored dither in place. Each pass reads forward of its writes.
function filterSource(values: Uint32Array, middle: number, weathering?: TextureChunk): void {
  for (let y = 0; y < SOURCE_SIDE; y++) {
    for (let x = 0; x < FILTERED_SIDE; x++) {
      const start = y * SOURCE_SIDE + x
      values[start] = filteredLine(values, start, 1, middle)
    }
  }
  if (weathering) {
    weatheredColumns(values, weathering, middle)
    return
  }
  for (let y = 0; y < FILTERED_SIDE; y++) {
    for (let x = 0; x < FILTERED_SIDE; x++) {
      const start = y * SOURCE_SIDE + x
      values[start] = filteredLine(values, start, SOURCE_SIDE, middle)
    }
  }
}

// Shift the two cumulative boundaries of the packed concrete/stone/asphalt
// mixture. The same monotone map moves both, so no material appears from
// nowhere and the original total coverage (including partial strokes) survives.
const CHIP_SALT = 0xd6e8feb9
const CHIP_RANGE = 128
const ASPHALT_SHIFT = MATERIAL_BITS + MATERIAL_BITS
function chipMixture(sample: number, x: number, y: number): number {
  const concrete = sample & OPAQUE
  const stone = sample >>> MATERIAL_BITS & OPAQUE
  const asphalt = sample >>> ASPHALT_SHIFT
  const total = concrete + stone + asphalt
  if (total === concrete || total === stone || total === asphalt) return sample
  const shift = ((noiseSeed(x, y, CHIP_SALT) & OPAQUE) - CHIP_RANGE) / CHIP_RANGE
  const slab = concrete + Math.round(shift * Math.min(concrete, total - concrete))
  const tar = asphalt - Math.round(shift * Math.min(asphalt, total - asphalt))
  return slab | ((total - slab - tar) << MATERIAL_BITS) | (tar << ASPHALT_SHIFT)
}

function weatheredColumns(values: Uint32Array, chunk: TextureChunk, middle: number): void {
  const left = chunk.x * PAINT_GRID - MASK_PADDING
  const top = chunk.y * PAINT_GRID - MASK_PADDING
  for (let y = 0; y < FILTERED_SIDE; y++) {
    for (let x = 0; x < FILTERED_SIDE; x++) {
      const start = y * SOURCE_SIDE + x
      values[start] = chipMixture(filteredLine(values, start, SOURCE_SIDE, middle), left + x, top + y)
    }
  }
}

function noiseAxis(position: number, step: number): NoiseAxis {
  const sample = position / step
  const cell = Math.floor(sample)
  return { index: cell + 1, weight: Math.round(NOISE_WEIGHTS * smoothDiffuse(sample - cell)) }
}

const maskAxis: MaskAxis[] = Array.from({ length: MASK_BLOCKS }, (_, index) => {
  let edge = 0
  if (index === 0) edge = -1
  else if (index === MASK_BLOCKS - 1) edge = 1
  const center = index * MASK_SCALE - MASK_PADDING + HALF_SAMPLE
  return { edge, index, noise: noiseAxis(center, FEATHER.fine.step) }
})

function noiseSeed(x: number, y: number, salt: number): number {
  const hash = Math.imul(x, COORDINATE_HASH.x) ^ Math.imul(y, COORDINATE_HASH.y) ^ salt
  const bits = Math.imul(hash ^ (hash >>> NOISE_BITS), COORDINATE_HASH.mix)
  return (bits & OPAQUE) | ((bits >>> MATERIAL_BITS & OPAQUE) << NOISE_BITS)
}

function noiseGrid({ x, y }: TextureChunk, step: number, salt: number): NoiseGrid {
  const cells = MASK_GRID / step
  const stride = cells + NEIGHBORHOOD_SIDE
  const values = new Uint32Array(stride * stride)
  const left = x * cells - 1
  const top = y * cells - 1
  for (let row = 0; row < stride; row++) {
    for (let column = 0; column < stride; column++) {
      values[row * stride + column] = noiseSeed(left + column, top + row, salt)
    }
  }
  return { values, stride }
}

// The two 8-bit noise channels share a packed interpolation. A 16-bit lane
// holds each channel's weighted sum, and both sides of a seam use the same grid cells.
function noiseAt({ values, stride }: NoiseGrid, x: NoiseAxis, y: NoiseAxis): number {
  const top = y.index * stride + x.index
  const bottom = top + stride
  const left = NOISE_WEIGHTS - x.weight
  const upper = (values[top] ?? 0) * left + (values[top + 1] ?? 0) * x.weight
  const lower = (values[bottom] ?? 0) * left + (values[bottom + 1] ?? 0) * x.weight
  return upper * (NOISE_WEIGHTS - y.weight) + lower * y.weight
}

function mixedNoiseSeed(broad: number, fine: number): number {
  const broadWeight = FEATHER.broad.weight / NOISE_AREA
  const u = Math.round((broad & NOISE_MASK) * broadWeight + (fine & OPAQUE) * FEATHER.fine.weight)
  const v = Math.round((broad >>> NOISE_BITS) * broadWeight + (fine >>> NOISE_BITS) * FEATHER.fine.weight)
  return u | (v << NOISE_BITS)
}

const featherAxis = Array.from({ length: MASK_GRID / FEATHER.fine.step + NEIGHBORHOOD_SIDE },
  (_, index) => noiseAxis((index - 1) * FEATHER.fine.step, FEATHER.broad.step))

function featherGrid(chunk: TextureChunk): NoiseGrid {
  const broad = noiseGrid(chunk, FEATHER.broad.step, FEATHER.broad.salt)
  const fine = noiseGrid(chunk, FEATHER.fine.step, FEATHER.fine.salt)
  // Merge broad pockets and finer breakup on the lattice before sampling any
  // mask pixels. A signed world position selects the same lattice on each side.
  let index = 0
  for (const y of featherAxis) {
    for (const x of featherAxis) {
      fine.values[index] = mixedNoiseSeed(noiseAt(broad, x, y), fine.values[index] ?? 0)
      index++
    }
  }
  return fine
}

function writeFlatBlock({ layers, alphaStep }: MaskField, sample: number, offset: number): void {
  let coverage = 0
  let rounded = 0
  for (const { shift, alpha } of layers) {
    coverage += (sample >>> shift & OPAQUE) * alphaStep
    const total = Math.round(coverage)
    const value = total - rounded
    alpha[offset] = value
    alpha[offset + RGBA] = value
    alpha[offset + MASK_STRIDE] = value
    alpha[offset + MASK_STRIDE + RGBA] = value
    rounded = total
  }
}

function writeMaskBlock(field: MaskField, x: MaskAxis, y: MaskAxis, offset: number): void {
  const { values, layers, noise, alphaStep } = field
  const top = y.index * SOURCE_SIDE + x.index
  const bottom = top + SOURCE_SIDE
  const a = values[top] ?? 0
  const b = values[top + 1] ?? 0
  const c = values[bottom] ?? 0
  const d = values[bottom + 1] ?? 0
  if ((a | b | c | d) === 0) return
  if (a === b && a === c && a === d) {
    writeFlatBlock(field, a, offset)
    return
  }

  // The four outputs between these source samples share the same warp and
  // retain their half-sample spacing. The gutter comprises one complete block.
  const warp = noiseAt(noise, x.noise, y.noise)
  const baseFraction = HALF_SAMPLE / MASK_SCALE
  const fx = baseFraction + ((warp & NOISE_MASK) - NOISE_MID) * NOISE_STEP
  const fy = baseFraction + ((warp >>> NOISE_BITS) - NOISE_MID) * NOISE_STEP
  let northwest = 0, northeast = 0, southwest = 0, southeast = 0
  for (const { shift, alpha } of layers) {
    const aLane = a >>> shift & OPAQUE, bLane = b >>> shift & OPAQUE
    const cLane = c >>> shift & OPAQUE, dLane = d >>> shift & OPAQUE
    const upperLeft = mixDiffuse(aLane, bLane, fx)
    const lowerLeft = mixDiffuse(cLane, dLane, fx)
    const upperRight = upperLeft + (bLane - aLane) * HALF_SAMPLE
    const lowerRight = lowerLeft + (dLane - cLane) * HALF_SAMPLE
    const nw = northwest + mixDiffuse(upperLeft, lowerLeft, fy) * alphaStep
    const ne = northeast + mixDiffuse(upperRight, lowerRight, fy) * alphaStep
    const sw = southwest + mixDiffuse(upperLeft, lowerLeft, fy + HALF_SAMPLE) * alphaStep
    const se = southeast + mixDiffuse(upperRight, lowerRight, fy + HALF_SAMPLE) * alphaStep
    // Cumulative rounding preserves the total alpha of adjacent materials.
    alpha[offset] = Math.round(nw) - Math.round(northwest)
    alpha[offset + RGBA] = Math.round(ne) - Math.round(northeast)
    alpha[offset + MASK_STRIDE] = Math.round(sw) - Math.round(southwest)
    alpha[offset + MASK_STRIDE + RGBA] = Math.round(se) - Math.round(southeast)
    northwest = nw
    northeast = ne
    southwest = sw
    southeast = se
  }
}

function seamColumns(occupied: readonly boolean[], dy: number): boolean[] {
  // The same four tiles determine both sides of a shared corner.
  const row = CENTER + dy * NEIGHBORHOOD_SIDE
  return [-1, 0, 1].map(dx => !!(occupied[CENTER + dx] && occupied[row] && occupied[row + dx]))
}

export function coverage(chunk: TextureChunk, paint: TexturePaint, environment: TrackEnvironmentId = 'grass'): Map<GrassMaterial, ImageData> {
  const values = new Uint32Array(SOURCE_SIDE * SOURCE_SIDE)
  const occupied = Array<boolean>(NEIGHBORHOOD_SIDE * NEIGHBORHOOD_SIDE).fill(false)
  let materials = copySource(values, { tile: chunk, dx: 0, dy: 0 })
  occupied[CENTER] = true
  for (const neighbor of adjacentTiles(chunk, paint)) {
    materials |= copySource(values, neighbor)
    occupied[CENTER + neighbor.dx + neighbor.dy * NEIGHBORHOOD_SIDE] = true
  }

  const masks = new Map<GrassMaterial, ImageData>()
  const layers: MaskLayer[] = []
  for (const { id } of GRASS_MATERIALS) {
    const shift = id * MATERIAL_BITS
    if ((materials >>> shift & OPAQUE) === 0) continue
    const image = new ImageData(MASK_SIDE, MASK_SIDE)
    masks.set(id, image)
    layers.push({ shift, alpha: image.data })
  }
  if (!layers.length) return masks

  const desert = environment === 'desert'
  filterSource(values, desert ? DESERT_FILTER_MIDDLE : FILTER_MIDDLE, environment === 'cityscape' && layers.length > 1 ? chunk : undefined)
  writeMask({ values, layers, noise: featherGrid(chunk), alphaStep: desert ? DESERT_ALPHA_STEP : ALPHA_STEP }, occupied)
  return masks
}

function writeMask(field: MaskField, occupied: readonly boolean[]): void {
  const seams = [-1, 0, 1].map(dy => seamColumns(occupied, dy))
  for (const y of maskAxis) {
    const columns = seams[y.edge + 1]
    let offset = y.index * MASK_SCALE * MASK_STRIDE + ALPHA
    for (const x of maskAxis) {
      if (columns?.[x.edge + 1]) writeMaskBlock(field, x, y, offset)
      offset += MASK_SCALE * RGBA
    }
  }
}
