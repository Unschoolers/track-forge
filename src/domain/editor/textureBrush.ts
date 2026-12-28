import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import {
  ERASE_TEXTURE, MAX_COVERAGE, MAX_PAINT_CHUNKS,
  MAX_PAINT_TILE_INDEX,
  PAINT_ALPHABET,
  PAINT_GRID,
  PAINT_TILE_SIZE,
  type TextureBrush,
  type TextureChunk,
  type TexturePaint,
} from '@/domain/track/texturePaint'

const SAMPLE_SIZE = PAINT_TILE_SIZE / PAINT_GRID
const SAMPLE_CENTER_FRACTION = 0.5
const SAMPLE_CENTER = SAMPLE_SIZE * SAMPLE_CENTER_FRACTION
const SAMPLES_PER_CHUNK = PAINT_GRID * PAINT_GRID
const MATERIAL_OFFSET = MAX_COVERAGE + 1
const FEATHER_START = 0.42
const EDGE_VARIATION = 0.18
const EDGE_FREQUENCY_X = 0.061
const EDGE_FREQUENCY_Y = 0.089
const SIGNED_NOISE_SCALE = 0.5
const FEATHER_CUBIC_WEIGHT = 3
const FEATHER_SLOPE = 2
const SAMPLE_X_SEED = 0x9e3779b1
const SAMPLE_Y_SEED = 0x85ebca6b
const DITHER_SHIFT = 16
const UNSIGNED_32_RANGE = 0x100000000

export type TextureStrokeRejection = 'bounds' | 'capacity'

interface SampleBounds {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

interface BrushSweep {
  readonly bounds: SampleBounds
  readonly start: Vector2
  readonly dx: number
  readonly dy: number
  readonly inverseLengthSquared: number
  readonly inverseRadiusSquared: number
  readonly maximumCoverage: number
}

interface DraftChunk {
  readonly base: TextureChunk | undefined
  readonly values: Uint8Array
  readonly coverage: Uint8Array
  result: TextureChunk | undefined
  dirty: boolean
}

interface ChunkPosition {
  readonly x: number
  readonly y: number
}

function brushSweep(start: Vector2, end: Vector2, brush: TextureBrush): BrushSweep {
  const { radius, opacity } = brush
  const dx = end.x - start.x
  const dy = end.y - start.y
  const lengthSquared = dx * dx + dy * dy
  return {
    bounds: {
      left: Math.min(start.x, end.x) - radius,
      right: Math.max(start.x, end.x) + radius,
      top: Math.min(start.y, end.y) - radius,
      bottom: Math.max(start.y, end.y) + radius,
    },
    start,
    dx,
    dy,
    inverseLengthSquared: lengthSquared ? 1 / lengthSquared : 0,
    inverseRadiusSquared: 1 / (radius * radius),
    maximumCoverage: Math.round(opacity * MAX_COVERAGE),
  }
}

function chunkBounds(bounds: SampleBounds): SampleBounds {
  return {
    left: Math.floor(bounds.left / PAINT_TILE_SIZE),
    right: Math.floor(bounds.right / PAINT_TILE_SIZE),
    top: Math.floor(bounds.top / PAINT_TILE_SIZE),
    bottom: Math.floor(bounds.bottom / PAINT_TILE_SIZE),
  }
}

function isWithinMap(bounds: SampleBounds): boolean {
  return bounds.left >= -MAX_PAINT_TILE_INDEX && bounds.right <= MAX_PAINT_TILE_INDEX &&
    bounds.top >= -MAX_PAINT_TILE_INDEX && bounds.bottom <= MAX_PAINT_TILE_INDEX
}

/** An expanded row intersects only a band of a diagonal sweep. Visit that band
 * so a sparse drag across a zoomed-out map never scans its whole rectangle. */
function sweepRow(sweep: BrushSweep, row: number, radius: number) {
  if (!sweep.dy) return { left: sweep.bounds.left, right: sweep.bounds.right }
  const y = row * PAINT_TILE_SIZE
  const enter = clamp((y - radius - sweep.start.y) / sweep.dy, 0, 1)
  const exit = clamp((y + PAINT_TILE_SIZE + radius - sweep.start.y) / sweep.dy, 0, 1)
  const x1 = sweep.start.x + sweep.dx * enter
  const x2 = sweep.start.x + sweep.dx * exit
  return { left: Math.min(x1, x2) - radius, right: Math.max(x1, x2) + radius }
}

function sampleCoverage(sweep: BrushSweep, brush: TextureBrush, x: number, y: number): number {
  const dx = x - sweep.start.x
  const dy = y - sweep.start.y
  const t = clamp((dx * sweep.dx + dy * sweep.dy) * sweep.inverseLengthSquared, 0, 1)
  const nearestX = dx - sweep.dx * t
  const nearestY = dy - sweep.dy * t
  const ratio = (nearestX * nearestX + nearestY * nearestY) * sweep.inverseRadiusSquared
  if (ratio >= 1) return 0
  if (ratio <= FEATHER_START - EDGE_VARIATION) return sweep.maximumCoverage
  // World-aligned noise jitters the feather without depending on event cadence
  // or the direction of the stroke.
  const noise = (1 + Math.sin(x * EDGE_FREQUENCY_X + y * EDGE_FREQUENCY_Y) *
    Math.sin(x * EDGE_FREQUENCY_Y - y * EDGE_FREQUENCY_X)) * SIGNED_NOISE_SCALE
  const feather = clamp((1 - ratio - noise * EDGE_VARIATION) / (1 - FEATHER_START), 0, 1)
  return Math.round(MAX_COVERAGE * brush.opacity * feather * feather * (FEATHER_CUBIC_WEIGHT - FEATHER_SLOPE * feather))
}

function materialDither(x: number, y: number): number {
  const sampleX = Math.floor(x / SAMPLE_SIZE)
  const sampleY = Math.floor(y / SAMPLE_SIZE)
  const seed = Math.imul(sampleX, SAMPLE_X_SEED) ^ Math.imul(sampleY, SAMPLE_Y_SEED)
  return (Math.imul(seed ^ (seed >>> DITHER_SHIFT), SAMPLE_X_SEED) >>> 0) / UNSIGNED_32_RANGE
}

function blendSample(base: number, coverage: number, material: TextureBrush['material'], x: number, y: number): number {
  const baseCoverage = base % MATERIAL_OFFSET
  const retained = Math.round(baseCoverage * (1 - coverage / MAX_COVERAGE))
  if (material === ERASE_TEXTURE) return retained ? base - baseCoverage + retained : 0
  const materialCode = material * MATERIAL_OFFSET
  const combined = retained + coverage
  const baseMaterial = base - baseCoverage
  if (!retained || baseMaterial === materialCode) return materialCode + combined
  // A sample stores one material. Dither the relative contributions so a
  // low-opacity brush is visible even over a fully opaque material.
  const resolvedMaterial = coverage >= materialDither(x, y) * combined ? materialCode : baseMaterial
  return resolvedMaterial + combined
}

function sampleIndex(world: number, origin: number): number {
  return clamp(Math.floor((world - origin) / SAMPLE_SIZE), 0, PAINT_GRID - 1)
}

function applySweepRow(
  draft: DraftChunk,
  sweep: BrushSweep,
  brush: TextureBrush,
  origin: Vector2,
  row: number,
): boolean {
  const y = origin.y + row * SAMPLE_SIZE + SAMPLE_CENTER
  const first = sampleIndex(sweep.bounds.left, origin.x)
  const last = sampleIndex(sweep.bounds.right, origin.x)
  let changed = false
  for (let column = first; column <= last; column += 1) {
    const index = row * PAINT_GRID + column
    const previousCoverage = draft.coverage[index] ?? 0
    if (previousCoverage >= sweep.maximumCoverage) continue
    const x = origin.x + column * SAMPLE_SIZE + SAMPLE_CENTER
    const coverage = sampleCoverage(sweep, brush, x, y)
    if (coverage <= previousCoverage) continue
    draft.coverage[index] = coverage
    const base = PAINT_ALPHABET.indexOf(draft.base?.data.charAt(index) || 'A')
    const value = blendSample(base, coverage, brush.material, x, y)
    if (draft.values[index] === value) continue
    draft.values[index] = value
    changed = true
  }
  return changed
}

function applySweep(
  draft: DraftChunk,
  sweep: BrushSweep,
  brush: TextureBrush,
  position: ChunkPosition,
): boolean {
  const origin = { x: position.x * PAINT_TILE_SIZE, y: position.y * PAINT_TILE_SIZE }
  const first = sampleIndex(sweep.bounds.top, origin.y)
  const last = sampleIndex(sweep.bounds.bottom, origin.y)
  let changed = false
  for (let row = first; row <= last; row += 1) {
    if (applySweepRow(draft, sweep, brush, origin, row)) changed = true
  }
  return changed
}

function draftChunk(base: TextureChunk | undefined): DraftChunk {
  const values = new Uint8Array(SAMPLES_PER_CHUNK)
  if (base) {
    for (let index = 0; index < values.length; index += 1) {
      values[index] = PAINT_ALPHABET.indexOf(base.data.charAt(index))
    }
  }
  return { base, values, coverage: new Uint8Array(SAMPLES_PER_CHUNK), result: base, dirty: false }
}

function encodeDraft(draft: DraftChunk): string | undefined {
  if (!draft.values.some(Boolean)) return undefined
  return Array.from(draft.values, value => PAINT_ALPHABET.charAt(value)).join('')
}

function intersects(bounds: SampleBounds, position: ChunkPosition): boolean {
  return position.x >= bounds.left && position.x <= bounds.right &&
    position.y >= bounds.top && position.y <= bounds.bottom
}

function chunkKey({ x, y }: ChunkPosition): string {
  return `${x}:${y}`
}

export class TextureStroke {
  private readonly base: ReadonlyMap<string, TextureChunk>
  private readonly drafts = new Map<string, DraftChunk & ChunkPosition>()
  private cached: TexturePaint | undefined
  private addedChunks = 0
  private last: Vector2 | undefined

  constructor(readonly brush: TextureBrush, paint: TexturePaint) {
    this.base = new Map(paint.map(tile => [chunkKey(tile), tile]))
  }

  add(position: Vector2): TextureStrokeRejection | undefined {
    if (this.last?.x === position.x && this.last.y === position.y) return undefined
    const sweep = brushSweep(this.last ?? position, position, this.brush)
    const bounds = chunkBounds(sweep.bounds)
    if (!isWithinMap(bounds)) return 'bounds'

    this.last = position
    if (sweep.maximumCoverage === 0) return undefined
    if (this.brush.material === ERASE_TEXTURE) {
      this.eraseSweep(sweep, bounds)
      return undefined
    }
    return this.paintSweep(sweep, bounds)
  }

  preview(): TexturePaint | undefined {
    if (this.cached || !this.drafts.size) return this.cached
    const updated = new Map(this.base)
    for (const [key, draft] of this.drafts) {
      const tile = this.previewChunk(draft)
      if (tile) updated.set(key, tile)
      else updated.delete(key)
    }
    this.cached = [...updated.values()].sort((a, b) => a.y - b.y || a.x - b.x)
    return this.cached
  }

  private previewChunk(draft: DraftChunk & ChunkPosition): TextureChunk | undefined {
    if (!draft.dirty) return draft.result
    const data = encodeDraft(draft)
    draft.result = data ? { x: draft.x, y: draft.y, data } : undefined
    draft.dirty = false
    return draft.result
  }

  private eraseSweep(sweep: BrushSweep, bounds: SampleBounds): void {
    for (const tile of this.base.values()) {
      if (intersects(bounds, tile)) this.applyToChunk(sweep, tile)
    }
  }

  private paintSweep(sweep: BrushSweep, bounds: SampleBounds): TextureStrokeRejection | undefined {
    for (let y = bounds.top; y <= bounds.bottom; y += 1) {
      const { left, right } = sweepRow(sweep, y, this.brush.radius)
      const first = Math.floor(left / PAINT_TILE_SIZE)
      const last = Math.floor(right / PAINT_TILE_SIZE)
      if (!this.paintRow(sweep, y, first, last)) return 'capacity'
    }
    return undefined
  }

  private paintRow(sweep: BrushSweep, y: number, first: number, last: number): boolean {
    for (let x = first; x <= last; x += 1) {
      if (!this.applyToChunk(sweep, { x, y })) return false
    }
    return true
  }

  private applyToChunk(sweep: BrushSweep, position: ChunkPosition): boolean {
    const key = chunkKey(position)
    const existing = this.drafts.get(key)
    const draft = existing ?? { ...position, ...draftChunk(this.base.get(key)) }
    if (!applySweep(draft, sweep, this.brush, position)) return true
    if (!existing && !draft.base && !this.reserveChunk()) return false
    this.drafts.set(key, draft)
    draft.dirty = true
    this.cached = undefined
    return true
  }

  private reserveChunk(): boolean {
    if (this.base.size + this.addedChunks >= MAX_PAINT_CHUNKS) return false
    this.addedChunks += 1
    return true
  }
}
