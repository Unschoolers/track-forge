import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GRASS_MATERIALS, type GrassMaterial, PAINT_GRID, type TextureChunk } from '@/domain/track/texturePaint'
import { coverage, MASK_GRID, MASK_PADDING, textureChunkCacheKey } from '@/presentation/environments/texturePaintMasks'

const MASK_SIDE = MASK_GRID + 2 * MASK_PADDING
const MID = MASK_SIDE / 2
const OPAQUE_DRY = 'P'
const OPAQUE_SOIL = 'f'
const OPAQUE_GRAVEL = 'v'
const HALF_DRY = 'I'

type Masks = ReturnType<typeof coverage>

class TestImageData {
  readonly data: Uint8ClampedArray

  constructor(readonly width: number, readonly height: number) {
    this.data = new Uint8ClampedArray(width * height * 4)
  }
}

beforeEach(() => vi.stubGlobal('ImageData', TestImageData))
afterEach(() => vi.unstubAllGlobals())

function tile(x: number, y: number, paint: string | ((col: number, row: number) => string)): TextureChunk {
  const data = typeof paint === 'string' ? paint.repeat(PAINT_GRID ** 2) :
    Array.from({ length: PAINT_GRID ** 2 }, (_, index) => paint(index % PAINT_GRID, Math.floor(index / PAINT_GRID))).join('')
  return { x, y, data }
}

function alpha(masks: Masks, id: GrassMaterial, x: number, y: number): number {
  return masks.get(id)?.data[(y * MASK_SIDE + x) * 4 + 3] ?? 0
}

function materialAlphas(masks: Masks, x: number, y: number): number[] {
  return GRASS_MATERIALS.map(({ id }) => alpha(masks, id, x, y))
}

it('averages alternating materials and preserves authored opacity in opaque and translucent interiors', () => {
  const dry = tile(0, 0, OPAQUE_DRY)
  const translucent = tile(0, 0, HALF_DRY)
  const dither = tile(0, 0, (x, y) => (x + y) % 2 ? OPAQUE_DRY : OPAQUE_SOIL)
  const blended = coverage(dither, [dither])

  expect(materialAlphas(coverage(dry, [dry]), MID, MID)).toEqual([255, 0, 0])
  expect(materialAlphas(coverage(translucent, [translucent]), MID, MID)).toEqual([136, 0, 0])
  expect(blended.get(0)).toMatchObject({ width: MASK_SIDE, height: MASK_SIDE })
  for (let y = MID - 4; y <= MID + 4; y++) {
    for (let x = MID - 4; x <= MID + 4; x++) {
      const dryAlpha = alpha(blended, 0, x, y)
      expect(dryAlpha).toBeGreaterThanOrEqual(127)
      expect(dryAlpha).toBeLessThanOrEqual(128)
      expect(dryAlpha + alpha(blended, 1, x, y)).toBe(255)
    }
  }
})

it.each(['grass', 'desert'] as const)('keeps independent %s coverage for all three materials at a fully painted junction', environment => {
  const mixed = tile(-2, 1, (x, y) => {
    if (y < PAINT_GRID / 2) return OPAQUE_GRAVEL
    return x < PAINT_GRID / 2 ? OPAQUE_DRY : OPAQUE_SOIL
  })
  const masks = coverage(mixed, [mixed], environment)

  expect(materialAlphas(masks, MID, MID).every(value => value > 0)).toBe(true)
  for (let y = MID - 6; y <= MID + 6; y++) {
    for (let x = MID - 6; x <= MID + 6; x++) {
      expect(materialAlphas(masks, x, y).reduce((sum, value) => sum + value, 0)).toBe(255)
    }
  }
})

it('softens the Desert paint-to-sand ramp while preserving the painted interior', () => {
  const edge = tile(-2, 1, x => x < PAINT_GRID / 2 ? 'A' : OPAQUE_DRY)
  const grass = coverage(edge, [edge], 'grass')
  const desert = coverage(edge, [edge], 'desert')
  const sample = (masks: Masks, x: number) => alpha(masks, 0, x, MID)
  const crossSection = Array.from({ length: 13 }, (_, x) => sample(desert, MID + x - 6))

  expect(sample(desert, MID - 3)).toBeGreaterThan(sample(grass, MID - 3))
  expect(sample(desert, MID + 2)).toBeLessThan(sample(grass, MID + 2))
  expect(crossSection).toEqual(crossSection.toSorted((a, b) => a - b))
  expect(crossSection[0]).toBe(0)
  expect(crossSection.at(-1)).toBe(255)
  for (const environment of ['cityscape', 'kids-room'] as const) {
    expect(coverage(edge, [edge], environment)).toEqual(grass)
  }
})

it('softens a straight material edge with world-aligned variation and no gap in coverage', () => {
  const join = tile(-1, 0, x => x < PAINT_GRID / 2 ? OPAQUE_DRY : OPAQUE_SOIL)
  const masks = coverage(join, [join])
  const transition = Array.from({ length: 16 }, (_, y) => alpha(masks, 1, MID - 1, MID + y - 8))
  const crossSection = Array.from({ length: 13 }, (_, x) => alpha(masks, 1, MID + x - 6, MID))

  expect(Math.max(...transition) - Math.min(...transition)).toBeGreaterThan(8)
  expect(crossSection).toEqual(crossSection.toSorted((a, b) => a - b))
  expect(crossSection[0]).toBe(0)
  expect(crossSection.at(-1)).toBe(255)
  expect(transition.every(value => value > 0 && value < 255)).toBe(true)
  for (let x = MID - 6; x <= MID + 6; x++) {
    expect(alpha(masks, 0, x, MID) + alpha(masks, 1, x, MID)).toBe(255)
  }
})

it.each(['vertical', 'horizontal'])('varies parallel %s edges with both world coordinates', orientation => {
  const vertical = orientation === 'vertical'
  const split = (x: number, y: number) => (vertical ? x : y) < PAINT_GRID / 2 ? OPAQUE_DRY : OPAQUE_SOIL
  const first = tile(-2, -2, split)
  const second = vertical ? tile(-1, -2, split) : tile(-2, -1, split)
  const paint = [first, second]
  const profile = (masks: Masks) => Array.from({ length: 32 }, (_, step) => {
    const along = MID + step - 16
    return vertical ? alpha(masks, 1, MID - 1, along) : alpha(masks, 1, along, MID - 1)
  })
  const firstEdge = profile(coverage(first, paint))
  const secondEdge = profile(coverage(second, paint))

  expect(Math.max(...firstEdge) - Math.min(...firstEdge)).toBeGreaterThan(8)
  expect(Math.max(...firstEdge.map((value, index) => Math.abs(value - (secondEdge[index] ?? 0))))).toBeGreaterThan(8)
  expect(profile(coverage(first, paint.toReversed()))).toEqual(firstEdge)
})

it.each(['grass', 'desert'] as const)('shares exact %s samples along signed edges and at a four-tile corner', environment => {
  const upperLeft = tile(-1, -1, OPAQUE_DRY)
  const upperRight = tile(0, -1, OPAQUE_SOIL)
  const lowerLeft = tile(-1, 0, OPAQUE_GRAVEL)
  const lowerRight = tile(0, 0, HALF_DRY)
  const paint = [upperLeft, upperRight, lowerLeft, lowerRight]
  const ul = coverage(upperLeft, paint, environment)
  const ur = coverage(upperRight, paint.toReversed(), environment)
  const ll = coverage(lowerLeft, paint, environment)
  const lr = coverage(lowerRight, paint, environment)

  for (let gutter = 0; gutter < 2 * MASK_PADDING; gutter++) {
    for (let line = 0; line < MASK_SIDE; line++) {
      expect(materialAlphas(ul, MASK_GRID + gutter, line)).toEqual(materialAlphas(ur, gutter, line))
      expect(materialAlphas(ul, line, MASK_GRID + gutter)).toEqual(materialAlphas(ll, line, gutter))
    }
    expect(materialAlphas(ul, MASK_GRID + gutter, MASK_GRID + gutter)).toEqual(materialAlphas(lr, gutter, gutter))
  }
  expect(materialAlphas(lr, MASK_PADDING, MASK_PADDING).every(value => value > 0)).toBe(true)
})

it.each(['grass', 'desert'] as const)('keeps %s corner samples aligned when one of the four signed tiles is missing', environment => {
  const northwest = tile(-1, -2, (x, y) => x + y < PAINT_GRID ? OPAQUE_SOIL : OPAQUE_DRY)
  const northeast = tile(0, -2, (x, y) => x < y ? OPAQUE_GRAVEL : HALF_DRY)
  const southwest = tile(-1, -1, (x, y) => x < y ? OPAQUE_DRY : OPAQUE_SOIL)
  const paint = [northwest, northeast, southwest]
  const nw = coverage(northwest, paint, environment)
  const ne = coverage(northeast, paint, environment)
  const sw = coverage(southwest, paint, environment)

  for (let gutter = 0; gutter < 2 * MASK_PADDING; gutter++) {
    for (let line = MASK_GRID - 4; line < MASK_SIDE; line++) {
      expect(materialAlphas(nw, MASK_GRID + gutter, line)).toEqual(materialAlphas(ne, gutter, line))
      expect(materialAlphas(nw, line, MASK_GRID + gutter)).toEqual(materialAlphas(sw, line, gutter))
    }
    for (let other = 0; other < 2 * MASK_PADDING; other++) {
      expect(materialAlphas(nw, MASK_GRID + gutter, MASK_GRID + other)).toEqual([0, 0, 0])
      expect(materialAlphas(ne, gutter, MASK_GRID + other)).toEqual(materialAlphas(sw, MASK_GRID + gutter, other))
    }
  }
})

it('fades to transparency at an absent tile edge and treats an empty tile as absent', () => {
  const center = tile(0, 0, OPAQUE_DRY)
  const east = tile(1, 0, OPAQUE_SOIL)
  const empty = tile(1, 0, 'A')
  const lone = coverage(center, [center])
  const adjoining = coverage(center, [center, east])

  expect(alpha(lone, 0, MASK_GRID - 3, MID)).toBe(255)
  const beforeEdge = alpha(lone, 0, MASK_GRID - 2, MID)
  const nearEdge = alpha(lone, 0, MASK_GRID - 1, MID)
  expect(nearEdge).toBeGreaterThan(0)
  expect(nearEdge).toBeLessThan(beforeEdge)
  expect(beforeEdge).toBeLessThan(255)
  expect(materialAlphas(lone, MASK_GRID, MID)).toEqual([0, 0, 0])
  expect(materialAlphas(lone, MASK_GRID + 1, MID)).toEqual([0, 0, 0])
  expect(coverage(center, [center, empty])).toEqual(lone)
  expect(textureChunkCacheKey(center, [center, empty])).toBe(textureChunkCacheKey(center, [center]))
  expect(alpha(adjoining, 0, MASK_GRID, MID) + alpha(adjoining, 1, MASK_GRID, MID)).toBe(255)
  expect(materialAlphas(adjoining, MASK_GRID, MASK_GRID)).toEqual([0, 0, 0])
  expect(materialAlphas(coverage(east, [center, east]), 0, MASK_GRID)).toEqual([0, 0, 0])
})

it('keys only the rows and columns needed by the filter and the presence of the adjacent tile', () => {
  const center = tile(-1, -1, OPAQUE_DRY)
  const east = tile(0, -1, OPAQUE_SOIL)
  const southEast = tile(0, 0, OPAQUE_GRAVEL)
  const key = textureChunkCacheKey(center, [center, east, southEast])
  const editEast = (column: number) => tile(east.x, east.y, (x, y) => x === column && y === 5 ? OPAQUE_DRY : OPAQUE_SOIL)
  const editCorner = (index: number) => tile(southEast.x, southEast.y, (x, y) => x === index && y === index ? OPAQUE_DRY : OPAQUE_GRAVEL)

  expect(textureChunkCacheKey(center, [center, editEast(1), southEast])).not.toBe(key)
  expect(textureChunkCacheKey(center, [center, editEast(2), southEast])).toBe(key)
  expect(textureChunkCacheKey(center, [center, east, editCorner(1)])).not.toBe(key)
  expect(textureChunkCacheKey(center, [center, east, editCorner(2)])).toBe(key)
  expect(textureChunkCacheKey(center, [center, tile(1, 0, OPAQUE_DRY), east, southEast])).toBe(key)
  const eastInterior = tile(east.x, east.y, (x, y) => x === 4 && y === 4 ? OPAQUE_SOIL : 'A')
  expect(textureChunkCacheKey(center, [center, eastInterior])).not.toBe(textureChunkCacheKey(center, [center]))
})

it('chips City joins without changing total opacity, adding a third material or opening a seam', () => {
  const left = tile(-1, -1, HALF_DRY)
  const right = tile(0, -1, OPAQUE_GRAVEL)
  const paint = [left, right]
  const base = coverage(left, paint)
  const city = coverage(left, paint, 'cityscape')
  const neighbor = coverage(right, paint.toReversed(), 'cityscape')
  const edge: number[] = []
  for (let y = 0; y < MASK_SIDE; y++) {
    const x = MASK_GRID
    const [slab, stone, tar] = materialAlphas(city, x, y)
    expect(stone).toBe(0)
    expect(alpha(city, 0, x, y) + alpha(city, 2, x, y)).toBe(alpha(base, 0, x, y) + alpha(base, 2, x, y))
    expect([slab, stone, tar]).toEqual(materialAlphas(neighbor, 0, y))
    if (y > 3 && y < MASK_GRID - 3) edge.push(alpha(city, 2, x, y))
  }
  expect(Math.max(...edge) - Math.min(...edge)).toBeGreaterThan(30)
  expect(materialAlphas(city, MID, MID)).toEqual([136, 0, 0])
})
