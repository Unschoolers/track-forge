import { describe, expect, it } from 'vitest'
import { naturalSceneryTransform } from '@/application/editor/naturalSceneryTransform'
import { normalizeAuthoredSceneryTransform, sceneryScale } from '@/domain/track/sceneryTransform'
import { SCENERY_KINDS_BY_ENVIRONMENT } from '@/domain/track/trackEnvironment'
import { raceTreeSpriteKind, sceneryPropSpriteKind } from '@/presentation/environments/sceneryBitmapArt'

const grid = Array.from({ length: 32 * 32 }, (_, index) => ({
  x: ((index % 32) - 16) * 64,
  y: (Math.floor(index / 32) - 16) * 64,
}))
const overheadKinds = ['tree', 'grass-shrub', 'grass-wildflowers'] as const

describe('natural scenery placement', () => {
  it.each(overheadKinds)('gives %s balanced scale and a slight tilt on regular grids', kind => {
    const transforms = grid.map(position => naturalSceneryTransform(kind, position))
    const scales = transforms.map(sceneryScale)
    const angles = transforms.map(({ rotation = 0 }) => rotation > 180 ? rotation - 360 : rotation)

    expect(new Set(scales)).toEqual(new Set([0.9, 0.95, 1, 1.05, 1.1]))
    expect(new Set(angles)).toEqual(new Set(Array.from({ length: 31 }, (_, index) => index - 15)))

    for (const scale of new Set(scales)) {
      const count = scales.filter(value => value === scale).length
      expect(count).toBeGreaterThan(grid.length * 0.15)
      expect(count).toBeLessThan(grid.length * 0.25)
    }
    expect(Math.abs(angles.reduce((total, angle) => total + angle, 0) / grid.length)).toBeLessThan(1)
    expect(angles.slice(0, 32)).not.toEqual(angles.slice(32, 64))
  })

  it('gives upright cacti both facings at every size without changing artwork choice', () => {
    const facingsByFrame = new Map<string, Set<string>>()
    let flipped = 0
    for (const position of grid) {
      const transform = naturalSceneryTransform('desert-cactus', position)
      const frame = sceneryPropSpriteKind({ ...position, kind: 'desert-cactus' })
      const facings = facingsByFrame.get(frame) ?? new Set<string>()
      facings.add(`${transform.rotation}:${transform.scale}`)
      facingsByFrame.set(frame, facings)
      if (transform.rotation === 180) flipped++
    }
    const expected = new Set([0, 180].flatMap(angle => [0.9, 0.95, 1, 1.05, 1.1].map(scale => `${angle}:${scale}`)))

    expect(facingsByFrame.size).toBe(4)
    for (const facings of facingsByFrame.values()) expect(facings).toEqual(expected)
    expect(flipped).toBeGreaterThan(grid.length * 0.45)
    expect(flipped).toBeLessThan(grid.length * 0.55)
  })

  it('produces stable, authorable transforms for origin, fractional and extreme positions', () => {
    const positions = [
      { x: 0, y: 0 },
      { x: -0.125, y: -0.375 },
      { x: 10_000_000, y: -10_000_000 },
    ]
    const transforms = positions.map(position => naturalSceneryTransform('tree', position))

    expect(positions.slice().reverse().map(position => naturalSceneryTransform('tree', position))).toEqual(transforms.slice().reverse())
    expect(new Set(transforms.map(transform => JSON.stringify(transform))).size).toBe(positions.length)
    for (const transform of transforms) {
      expect(normalizeAuthoredSceneryTransform(transform)).toBeDefined()
      expect(transform.rotation).toBeGreaterThanOrEqual(0)
      expect(transform.rotation).toBeLessThan(360)
    }

    const fractionalPositions = Array.from({ length: 8 }, (_, index) => ({ x: index / 16, y: 0.0625 }))
    const fractionalRotations = fractionalPositions.map(position => naturalSceneryTransform('tree', position).rotation)
    expect(new Set(fractionalRotations).size).toBeGreaterThan(4)
  })

  it('varies tree scale and tilt across each of the existing random canopies', () => {
    const frames = grid.map(position => ({
      frame: raceTreeSpriteKind(position),
      transform: naturalSceneryTransform('tree', position),
    }))
    const canopies = new Set(frames.map(({ frame }) => frame))

    expect(canopies.size).toBe(4)
    for (const canopy of canopies) {
      const transforms = frames.filter(({ frame }) => frame === canopy).map(({ transform }) => transform)
      expect(new Set(transforms.map(sceneryScale)).size).toBe(5)
      expect(new Set(transforms.map(({ rotation }) => rotation)).size).toBeGreaterThan(24)
    }
  })

  it('leaves all other scenery transforms at their default', () => {
    for (const kind of Object.values(SCENERY_KINDS_BY_ENVIRONMENT).flat()) {
      if (kind === 'desert-cactus' || kind === 'grass-shrub' || kind === 'grass-wildflowers') continue
      expect(naturalSceneryTransform(kind, { x: 64, y: 64 })).toEqual({})
    }
  })
})
