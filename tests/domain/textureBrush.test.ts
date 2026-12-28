import { describe, expect, it } from 'vitest'
import { TextureStroke } from '@/domain/editor/textureBrush'
import type { Vector2 } from '@/domain/model'
import {
  MAX_PAINT_CHUNKS,
  MAX_PAINT_TILE_INDEX,
  PAINT_ALPHABET,
  PAINT_GRID,
  PAINT_TILE_SIZE,
  type TextureBrush,
  type TexturePaint,
} from '@/domain/track/texturePaint'

const SOIL: TextureBrush = { material: 1, radius: 32, opacity: 0.5 }

function stroke(points: readonly Vector2[], brush = SOIL, paint: TexturePaint = []): TexturePaint {
  const draft = new TextureStroke(brush, paint)
  for (const point of points) expect(draft.add(point)).toBeUndefined()
  return draft.preview() ?? paint
}

function sample(paint: TexturePaint, x: number, y: number): number {
  const tileX = Math.floor(x / PAINT_TILE_SIZE)
  const tileY = Math.floor(y / PAINT_TILE_SIZE)
  const chunk = paint.find(chunk => chunk.x === tileX && chunk.y === tileY)
  const sampleSize = PAINT_TILE_SIZE / PAINT_GRID
  const column = Math.floor((x - tileX * PAINT_TILE_SIZE) / sampleSize)
  const row = Math.floor((y - tileY * PAINT_TILE_SIZE) / sampleSize)
  return PAINT_ALPHABET.indexOf(chunk?.data.charAt(row * PAINT_GRID + column) || 'A')
}

describe('texture brush strokes', () => {
  it('sweeps continuously across signed chunk boundaries regardless of pointer sampling', () => {
    const start = { x: -412, y: -412 }
    const finish = { x: 436, y: 436 }
    const sparse = stroke([start, finish])
    const dense = stroke([start, { x: -20, y: -20 }, { x: 260, y: 260 }, finish, start])

    expect(sparse).toEqual(dense)
    for (let coordinate = -412; coordinate <= 436; coordinate += 8) {
      expect(sample(sparse, coordinate, coordinate)).toBe(24)
    }
    expect(sample(sparse, 120, 200)).toBe(0)
  })

  it('uses feathered edges and blends repeated strokes against the original paint', () => {
    const center = { x: 68, y: 68 }
    const first = stroke([center])
    const second = stroke([center, center], SOIL, first)

    expect(sample(first, 68, 68)).toBe(24)
    expect(sample(second, 68, 68)).toBe(28)
    expect(sample(first, 92, 68)).toBeGreaterThan(16)
    expect(sample(first, 92, 68)).toBeLessThan(24)
    expect(sample(first, 108, 68)).toBe(0)
    expect(new Set(first.flatMap(chunk => [...chunk.data])).size).toBeGreaterThan(4)
  })

  it('can tint over existing paint and remove fully erased chunks', () => {
    const center = { x: 252, y: -4 }
    const first = stroke([center])
    const second = stroke([center], { ...SOIL, material: 2, opacity: 1 }, first)
    const partial = stroke([center], { ...SOIL, material: 3 }, second)
    const erased = stroke([center], { material: 3, radius: 112, opacity: 1 }, partial)

    expect(first).toHaveLength(4)
    expect(sample(second, center.x, center.y)).toBe(47)
    expect(sample(partial, center.x, center.y)).toBe(39)
    expect(erased).toEqual([])
  })

  it('lays low-opacity texture over an opaque material without flattening the underlying coverage', () => {
    const center = { x: 68, y: 68 }
    const dryGrass = stroke([center], { material: 0, radius: 112, opacity: 1 })
    const mixed = stroke([center], { material: 1, radius: 64, opacity: 0.2 }, dryGrass)
    const core = [52, 60, 68, 76, 84].flatMap(y => [52, 60, 68, 76, 84].map(x => sample(mixed, x, y)))

    expect(new Set(core)).toEqual(new Set([15, 31]))
  })

  it('retains unchanged chunk objects and cached preview identity', () => {
    const base = stroke([{ x: -200, y: -220 }, { x: -190, y: -210 }])
    const draft = new TextureStroke(SOIL, base)
    const center = { x: 400, y: 400 }
    draft.add(center)
    const preview = draft.preview()
    draft.add(center)

    expect(preview?.[0]).toBe(base[0])
    expect(draft.preview()).toBe(preview)
  })

  it('bounds oversized drags and allows erasing at capacity', () => {
    const capped = Array.from({ length: MAX_PAINT_CHUNKS }, (_, x) => ({
      x, y: 0, data: 'B'.repeat(PAINT_GRID ** 2),
    }))
    const draft = new TextureStroke(SOIL, capped)
    expect(draft.add({ x: 68, y: 68 })).toBeUndefined()
    expect(draft.add({ x: -68, y: 68 })).toBe('capacity')
    expect(new TextureStroke(SOIL, []).add({ x: Infinity, y: 0 })).toBe('bounds')
    expect(new TextureStroke(SOIL, []).add({ x: MAX_PAINT_TILE_INDEX * PAINT_TILE_SIZE, y: 0 })).toBeUndefined()
    expect(stroke([{ x: 68, y: 68 }], { material: 3, radius: 64, opacity: 1 }, capped))
      .toHaveLength(MAX_PAINT_CHUNKS)
  })
})
