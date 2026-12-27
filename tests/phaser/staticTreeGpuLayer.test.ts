import { describe, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { raceTreeCanopyTint, renderStaticTreeCanopies, renderTrees, type TreePrimitive } from '@/phaser/rendering/treeRenderer'

vi.mock('@/presentation/environments/sceneryBitmapArt', async importOriginal => ({
  ...await importOriginal<typeof import('@/presentation/environments/sceneryBitmapArt')>(),
  getSceneryAtlas: () => ({ id: 'shared' }),
}))
vi.mock('@/phaser/rendering/sceneryAtlasTexture', async importOriginal => ({
  ...await importOriginal<typeof import('@/phaser/rendering/sceneryAtlasTexture')>(),
  registerSceneryAtlas: () => 'tree',
}))
vi.mock('@/phaser/rendering/sceneryShadowAtlas', async importOriginal => ({
  ...await importOriginal<typeof import('@/phaser/rendering/sceneryShadowAtlas')>(),
  registerShadowAtlas: () => 'shadow',
}))

const samplePositions = Array.from({ length: 24 }, (_, index) => ({ x: -1182.75 + 113.25 * index, y: 314.14 + 29.8 * index }))

describe('static race tree GPU batches', () => {
  it('uses bounded GPU layers with the same canopy size, origin, position and depth', () => {
    const addMember = vi.fn()
    const layer = { addMember, setDepth: vi.fn().mockReturnThis() }
    const spriteGPULayer = vi.fn(() => layer)
    const scene = { add: { spriteGPULayer } } as unknown as Phaser.Scene
    const canopy: TreePrimitive = {
      layer: 'canopy', x: 12, y: 32, radiusX: 28, radiusY: 28, rotation: Math.PI / 2, color: 0xffffff, alpha: 1, baseHeight: 0,
    }
    renderStaticTreeCanopies(scene, 'tree', 68, { height: 34, depth: 5, canopies: Array.from({ length: 513 }, () => canopy) })
    expect(spriteGPULayer.mock.calls).toEqual([['tree', 512], ['tree', 1]])
    expect(layer.setDepth).toHaveBeenCalledWith(5)
    expect(addMember).toHaveBeenCalledTimes(513)
    expect(addMember).toHaveBeenCalledWith({
      x: 12, y: 32, frame: '__BASE', originX: 0.5, originY: 0.5, scaleX: 56 / 68, scaleY: 56 / 34, rotation: Math.PI / 2,
    })
  })
})

describe('race canopy grading', () => {
  it('varies repeated placements but remains stable when ordering or culling changes', () => {
    const tints = samplePositions.map(tree => raceTreeCanopyTint(tree, false, 'none'))
    expect(new Set(tints).size).toBeGreaterThan(3)
    const reversed = [...samplePositions].reverse().map(tree => raceTreeCanopyTint({ ...tree, season: 'summer' }, false, 'none'))
    expect(reversed).toEqual([...tints].reverse())
    expect(samplePositions.slice(6, 12).map(tree => raceTreeCanopyTint(tree, false, 'none'))).toEqual(tints.slice(6, 12))
  })

  it.each([{ night: true, material: 'none' }, { night: false, material: 'snow' }] as const)(
    'keeps existing snowy and night artwork readable ($night / $material)',
    ({ night, material }) => {
      const tints = samplePositions.map(tree => raceTreeCanopyTint({ ...tree, season: 'autumn' }, night, material))
      expect(new Set(tints).size).toBeGreaterThan(1)
      for (const tint of tints) {
        const channels = [tint >> 16, (tint >> 8) & 0xff, tint & 0xff]
        expect(Math.min(...channels)).toBeGreaterThanOrEqual(239)
        expect(Math.max(...channels) - Math.min(...channels)).toBeLessThanOrEqual(7)
      }
    },
  )

  it('uses authored seasonal frames and keeps the shaded silhouettes untinted within the existing batches', () => {
    const canopyMembers = vi.fn()
    const shadowMembers = vi.fn()
    const layer = (addMember: typeof canopyMembers) => ({ addMember, setDepth: vi.fn().mockReturnThis() })
    const spriteGPULayer = vi.fn((texture: string) => layer(texture === 'tree' ? canopyMembers : shadowMembers))
    const scene = { add: { spriteGPULayer } }
    const graphics = (depth: number) => ({ depth, clear: vi.fn(), scene }) as unknown as Phaser.GameObjects.Graphics
    const tree = { x: 24, y: 32, season: 'autumn' as const, scale: 0.5, rotation: 60 }
    renderTrees(graphics(1), [tree], false, { staticGpuBatch: true, canopyGraphics: graphics(2) })

    const tint = raceTreeCanopyTint(tree, false, 'none')
    expect(spriteGPULayer.mock.calls).toEqual([['shadow', 1], ['tree', 1]])
    expect(canopyMembers).toHaveBeenCalledWith({
      x: tree.x, y: tree.y, frame: 'tree-autumn', originX: 0.5, originY: 0.5,
      scaleX: 62 / 256, scaleY: 62 / 256, rotation: Math.PI / 3,
      tintTopLeft: tint, tintTopRight: tint, tintBottomLeft: tint, tintBottomRight: tint,
    })
    expect(shadowMembers).toHaveBeenCalledWith(expect.objectContaining({ frame: 'tree-autumn', rotation: Math.PI / 3, alpha: 0.38 }))
    expect(shadowMembers.mock.calls[0]?.[0]).not.toHaveProperty('tintTopLeft')
  })
})
