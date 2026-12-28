import { describe, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { raceTreeCanopyTint, renderStaticTreeCanopies, renderTrees, type TreePrimitive } from '@/phaser/rendering/treeRenderer'
import { raceTreeSpriteKind } from '@/presentation/environments/sceneryBitmapArt'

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
type CapturedCanopy = Pick<Phaser.Types.GameObjects.SpriteGPULayer.Member,
  'tintTopLeft' | 'tintTopRight' | 'tintBottomLeft' | 'tintBottomRight'> & { frame: string; x: number; y: number }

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
  it.each([{ night: false, material: 'none' }, { night: false, material: 'snow' }, { night: true, material: 'none' }] as const)(
    'shares four summer shapes between canopy and projected shadow without extra batches ($night / $material)',
    ({ night, material }) => {
      const canopyMembers = vi.fn((_member: CapturedCanopy) => undefined)
      const shadowMembers = vi.fn((_member: { frame: string; x: number; y: number }) => undefined)
      const spriteGPULayer = vi.fn((texture: string) => ({
        addMember: texture === 'tree' ? canopyMembers : shadowMembers,
        setDepth: vi.fn().mockReturnThis(),
      }))
      const scene = { add: { spriteGPULayer } }
      const fillEllipse = vi.fn()
      const graphics = { depth: 1, clear: vi.fn(), scene, fillStyle: vi.fn(), fillEllipse } as unknown as Phaser.GameObjects.Graphics
      renderTrees(graphics, samplePositions, night, { staticGpuBatch: true, material })

      const frames = samplePositions.map(raceTreeSpriteKind)
      expect(new Set(frames)).toEqual(new Set(['tree', 'tree-summer-2', 'tree-summer-3', 'tree-summer-4']))
      expect(canopyMembers.mock.calls.map(([member]) => member.frame)).toEqual(frames)
      expect(canopyMembers.mock.calls.map(([member]) => ({ x: member.x, y: member.y }))).toEqual(samplePositions)
      if (night || material === 'snow') {
        for (const [{ tintTopLeft, tintTopRight, tintBottomLeft, tintBottomRight }] of canopyMembers.mock.calls) {
          expect(new Set([tintTopLeft, tintTopRight, tintBottomLeft, tintBottomRight]).size).toBe(1)
        }
      }
      if (night) {
        expect(spriteGPULayer.mock.calls).toEqual([['tree', samplePositions.length]])
        expect(fillEllipse).toHaveBeenCalledTimes(samplePositions.length)
      } else {
        expect(spriteGPULayer.mock.calls).toEqual([['shadow', samplePositions.length], ['tree', samplePositions.length]])
        expect(shadowMembers.mock.calls.map(([member]) => member.frame)).toEqual(frames)
        expect(shadowMembers.mock.calls.map(([member]) => ({ x: member.x, y: member.y }))).not.toEqual(samplePositions)
      }
    },
  )

  it('uses the same canopy and shadow art in the editor as in the race', () => {
    const tree = samplePositions.find(tree => raceTreeSpriteKind(tree) !== 'tree')
    if (!tree) throw new Error('Missing variant placement')
    const sprite = {
      setTexture: vi.fn().mockReturnThis(), setPosition: vi.fn().mockReturnThis(), setDepth: vi.fn().mockReturnThis(),
      setDisplaySize: vi.fn().mockReturnThis(), setRotation: vi.fn().mockReturnThis(), setAlpha: vi.fn().mockReturnThis(),
      setVisible: vi.fn().mockReturnThis(),
    }
    const scene = { add: { image: vi.fn(() => sprite) } }
    const graphics = { depth: 1, clear: vi.fn(), scene } as unknown as Phaser.GameObjects.Graphics
    renderTrees(graphics, [tree], false)
    const frame = raceTreeSpriteKind(tree)
    expect(sprite.setTexture.mock.calls).toEqual([['shadow', frame], ['tree', frame]])
  })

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

  it.each([
    { rotation: 0, litCorner: 'tintTopLeft', shadedCorner: 'tintBottomRight' },
    { rotation: 90, litCorner: 'tintBottomLeft', shadedCorner: 'tintTopRight' },
  ] as const)('lights seasonal crowns from the same world direction at $rotation degrees', ({ rotation, litCorner, shadedCorner }) => {
    const canopyMembers = vi.fn()
    const shadowMembers = vi.fn()
    const layer = (addMember: typeof canopyMembers) => ({ addMember, setDepth: vi.fn().mockReturnThis() })
    const spriteGPULayer = vi.fn((texture: string) => layer(texture === 'tree' ? canopyMembers : shadowMembers))
    const scene = { add: { spriteGPULayer } }
    const graphics = (depth: number) => ({ depth, clear: vi.fn(), scene }) as unknown as Phaser.GameObjects.Graphics
    const tree = { x: 24, y: 32, season: 'autumn' as const, scale: 0.5, rotation }
    renderTrees(graphics(1), [tree], false, { staticGpuBatch: true, canopyGraphics: graphics(2) })

    const tint = raceTreeCanopyTint(tree, false, 'none')
    const frame = raceTreeSpriteKind(tree)
    expect(frame).toMatch(/^tree-autumn(?:-[2-4])?$/)
    expect(spriteGPULayer.mock.calls).toEqual([['shadow', 1], ['tree', 1]])
    expect(canopyMembers).toHaveBeenCalledWith(expect.objectContaining({
      x: tree.x, y: tree.y, frame, originX: 0.5, originY: 0.5,
      scaleX: 62 / 256, scaleY: 62 / 256, rotation: rotation * Math.PI / 180,
      [litCorner]: tint,
    }))
    expect(canopyMembers.mock.calls[0]?.[0][shadedCorner]).toBeLessThan(tint)
    expect(shadowMembers).toHaveBeenCalledWith(expect.objectContaining({ frame, rotation: rotation * Math.PI / 180 }))
    expect(shadowMembers.mock.calls[0]?.[0]).not.toHaveProperty('tintTopLeft')
  })
})
