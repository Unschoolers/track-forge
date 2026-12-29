import type Phaser from 'phaser'
import { describe, expect, it, vi } from 'vitest'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { createPuddleReflectionTexture } from '@/phaser/rendering/puddleReflectionTexture'
import { raceTreeSpriteKind, sceneryPropSpriteKind, SCENERY_ATLASES, type ScenerySpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import { requireFixture } from '../fixtures/requireFixture'

vi.mock('@/presentation/environments/sceneryBitmapArt', async importOriginal => {
  const art = await importOriginal<typeof import('@/presentation/environments/sceneryBitmapArt')>()
  return { ...art, getSceneryAtlas: (kind: ScenerySpriteKind) => ({ ...art.SCENERY_ATLASES.find(item => item.kinds.some(frame => frame === kind)), source: {} }) }
})

describe('race scenery reflections', () => {
  it('reflects matching world-facing roofs and mirrored street furniture', () => {
    const geometry = buildTrackGeometry({ routeKind: 'point-to-point', terrain: { cellSize: 32, cells: [] },
      points: [{ x: 0, y: 0, surface: 'street' }, { x: 600, y: 0, surface: 'street' }] })
    const trees = Array.from({ length: 12 }, (_, index) => ({ x: 80 + index * 36, y: 80, rotation: 45 }))
    const roofs = trees.map(({ x, y }, index) => ({
      kind: 'city-building' as const, x, y: -y, rotation: index % 2 === 0 ? 180 : 45, facing: 'west' as const,
    }))
    const scenery = [...roofs, { kind: 'city-bus-stop' as const, x: 530, y: -80, rotation: 180 }]
    const treeFrames = trees.map(raceTreeSpriteKind)
    const propFrames = scenery.map(sceneryPropSpriteKind)
    expect(new Set(treeFrames).size).toBe(4)
    expect(new Set(propFrames).size).toBeGreaterThan(1)
    const expectedCells = [...treeFrames, ...propFrames].map(kind => {
      const atlas = SCENERY_ATLASES.find(item => item.kinds.some(frame => frame === kind))
      if (!atlas) throw new Error(`Missing atlas for ${kind}`)
      const frames: readonly ScenerySpriteKind[] = atlas.kinds
      const cell = frames.indexOf(kind)
      return [cell % atlas.columns * 256, Math.floor(cell / atlas.columns) * 256, 256, 256]
    })
    const drawImage = vi.fn()
    const context = { drawImage, setTransform: vi.fn(), save: vi.fn(), restore: vi.fn(), translate: vi.fn(),
      transform: vi.fn(), rotate: vi.fn(), scale: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), arc: vi.fn(), fill: vi.fn() }
    const scene = { textures: { createCanvas: vi.fn(() => ({ context, refresh: vi.fn() })) } } as unknown as Phaser.Scene
    const plan = { origin: { x: 0, y: -50 }, extent: { x: 600, y: 100 }, width: 600, height: 100 }
    expect(createPuddleReflectionTexture(scene, 'reflection', plan, { geometry, track: { trees, scenery }, environment: 'cityscape', night: false, maxSize: 512 })).toBe('reflection')
    expect(drawImage.mock.calls.map(call => call.slice(1, 5))).toEqual(expectedCells)
    expect(context.rotate.mock.calls).toEqual([
      ...trees.map(() => [Math.PI / 4]),
      ...roofs.map(prop => [prop.rotation === 180 ? 3 * Math.PI / 2 : 3 * Math.PI / 4]),
      [0],
    ])
    expect(context.scale).toHaveBeenCalledExactlyOnceWith(-1, 1)
    const mirrorOrder = requireFixture(context.scale.mock.invocationCallOrder[0])
    expect(mirrorOrder).toBeGreaterThan(requireFixture(context.rotate.mock.invocationCallOrder.at(-1)))
    expect(mirrorOrder).toBeLessThan(requireFixture(drawImage.mock.invocationCallOrder.at(-1)))
  })
})
