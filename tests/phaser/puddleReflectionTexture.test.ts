import type Phaser from 'phaser'
import { describe, expect, it, vi } from 'vitest'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { createPuddleReflectionTexture } from '@/phaser/rendering/puddleReflectionTexture'
import { raceTreeSpriteKind, SCENERY_ATLASES } from '@/presentation/environments/sceneryBitmapArt'

vi.mock('@/presentation/environments/sceneryBitmapArt', async importOriginal => {
  const art = await importOriginal<typeof import('@/presentation/environments/sceneryBitmapArt')>()
  const atlas = art.SCENERY_ATLASES.find(item => item.id === 'shared')
  return { ...art, getSceneryAtlas: () => ({ ...atlas, source: {} }) }
})

describe('race tree reflections', () => {
  it('mirrors the same original or variant canopy cell chosen for each tree placement', () => {
    const geometry = buildTrackGeometry({ routeKind: 'point-to-point', terrain: { cellSize: 32, cells: [] },
      points: [{ x: 0, y: 0, surface: 'street' }, { x: 600, y: 0, surface: 'street' }] })
    const trees = Array.from({ length: 12 }, (_, index) => ({ x: 80 + index * 36, y: 80 }))
    const shared = SCENERY_ATLASES.find(item => item.id === 'shared')
    if (!shared) throw new Error('Missing shared tree atlas')
    const expectedFrames = trees.map(raceTreeSpriteKind)
    expect(new Set(expectedFrames).size).toBe(3)
    const expectedCells = expectedFrames.map(kind => {
      const cell = shared.kinds.indexOf(kind)
      return [cell % 2 * 256, Math.floor(cell / 2) * 256, 256, 256]
    })
    const drawImage = vi.fn()
    const context = { drawImage, setTransform: vi.fn(), save: vi.fn(), restore: vi.fn(), translate: vi.fn(),
      transform: vi.fn(), rotate: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), arc: vi.fn(), fill: vi.fn() }
    const scene = { textures: { createCanvas: vi.fn(() => ({ context, refresh: vi.fn() })) } } as unknown as Phaser.Scene
    const plan = { origin: { x: 0, y: -50 }, extent: { x: 600, y: 100 }, width: 600, height: 100 }
    expect(createPuddleReflectionTexture(scene, 'reflection', plan, { geometry, track: { trees }, environment: 'grass', night: false, maxSize: 512 })).toBe('reflection')
    expect(drawImage.mock.calls.map(call => call.slice(1, 5))).toEqual(expectedCells)
  })
})
