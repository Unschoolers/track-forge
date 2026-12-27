import type Phaser from 'phaser'
import { describe, expect, it, vi } from 'vitest'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { createPuddleReflectionTexture } from '@/phaser/rendering/puddleReflectionTexture'
import { raceTreeSpriteKind, sceneryPropSpriteKind, SCENERY_ATLASES, type ScenerySpriteKind } from '@/presentation/environments/sceneryBitmapArt'

vi.mock('@/presentation/environments/sceneryBitmapArt', async importOriginal => {
  const art = await importOriginal<typeof import('@/presentation/environments/sceneryBitmapArt')>()
  return { ...art, getSceneryAtlas: (kind: ScenerySpriteKind) => ({ ...art.SCENERY_ATLASES.find(item => item.kinds.some(frame => frame === kind)), source: {} }) }
})

describe('race scenery reflections', () => {
  it('mirrors the matching tree and building artwork for every placement', () => {
    const geometry = buildTrackGeometry({ routeKind: 'point-to-point', terrain: { cellSize: 32, cells: [] },
      points: [{ x: 0, y: 0, surface: 'street' }, { x: 600, y: 0, surface: 'street' }] })
    const trees = Array.from({ length: 12 }, (_, index) => ({ x: 80 + index * 36, y: 80 }))
    const scenery = trees.map(({ x, y }) => ({ kind: 'city-building' as const, x, y: -y }))
    const treeFrames = trees.map(raceTreeSpriteKind)
    const propFrames = scenery.map(sceneryPropSpriteKind)
    expect(new Set(treeFrames).size).toBe(4)
    expect(new Set(propFrames).size).toBeGreaterThan(1)
    const expectedCells = [...treeFrames, ...propFrames].map(kind => {
      const atlas = SCENERY_ATLASES.find(item => item.kinds.some(frame => frame === kind))
      if (!atlas) throw new Error(`Missing atlas for ${kind}`)
      const cell = atlas.kinds.findIndex(frame => frame === kind)
      return [cell % atlas.columns * 256, Math.floor(cell / atlas.columns) * 256, 256, 256]
    })
    const drawImage = vi.fn()
    const context = { drawImage, setTransform: vi.fn(), save: vi.fn(), restore: vi.fn(), translate: vi.fn(),
      transform: vi.fn(), rotate: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), arc: vi.fn(), fill: vi.fn() }
    const scene = { textures: { createCanvas: vi.fn(() => ({ context, refresh: vi.fn() })) } } as unknown as Phaser.Scene
    const plan = { origin: { x: 0, y: -50 }, extent: { x: 600, y: 100 }, width: 600, height: 100 }
    expect(createPuddleReflectionTexture(scene, 'reflection', plan, { geometry, track: { trees, scenery }, environment: 'cityscape', night: false, maxSize: 512 })).toBe('reflection')
    expect(drawImage.mock.calls.map(call => call.slice(1, 5))).toEqual(expectedCells)
  })
})
