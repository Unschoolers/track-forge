import { describe, expect, it, vi } from 'vitest'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { createPuddleReflectionTexture } from '@/phaser/rendering/puddleReflectionTexture'
import { raceTreeSpriteKind, sceneryPropSpriteKind, SCENERY_ATLASES, type ScenerySpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import type { ZoneItem } from '@/presentation/environments/zonePlacement'

const { createZoneStamp } = vi.hoisted(() => ({ createZoneStamp: vi.fn(() => ({ zoneStamp: true })) }))

vi.mock('@/presentation/environments/zoneStamps', async importOriginal => ({
  ...await importOriginal<typeof import('@/presentation/environments/zoneStamps')>(),
  createZoneStamp,
}))

vi.mock('@/presentation/environments/sceneryBitmapArt', async importOriginal => {
  const art = await importOriginal<typeof import('@/presentation/environments/sceneryBitmapArt')>()
  return { ...art, getSceneryAtlas: (kind: ScenerySpriteKind) => ({ ...art.SCENERY_ATLASES.find(item => item.kinds.some(frame => frame === kind)), source: {} }) }
})

function reflectionScene() {
  const drawImage = vi.fn()
  const context = { drawImage, setTransform: vi.fn(), save: vi.fn(), restore: vi.fn(), translate: vi.fn(),
    transform: vi.fn(), rotate: vi.fn(), scale: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), arc: vi.fn(), fill: vi.fn() }
  const createCanvas = vi.fn().mockReturnValue({ context, refresh: vi.fn() })
  return { scene: { textures: { createCanvas } }, drawImage, context }
}

describe('race scenery reflections', () => {
  it('reflects matching world-facing roofs and rotated street furniture', () => {
    const geometry = buildTrackGeometry({ routeKind: 'point-to-point', terrain: { cellSize: 32, cells: [] },
      points: [{ x: 0, y: 0, surface: 'street' }, { x: 600, y: 0, surface: 'street' }] })
    const trees = Array.from({ length: 12 }, (_, index) => ({ x: 80 + index * 36, y: 80, rotation: 45 }))
    const roofs = trees.map(({ x, y }, index) => ({
      kind: 'city-building' as const, x, y: -y, rotation: index % 2 === 0 ? 180 : 45, facing: 'west' as const,
    }))
    const scenery = [...roofs, { kind: 'city-bus-stop' as const, facing: 'east' as const, x: 530, y: -80, rotation: 180 }]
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
    const { drawImage, context, scene } = reflectionScene()
    const plan = { origin: { x: 0, y: -50 }, extent: { x: 600, y: 100 }, width: 600, height: 100 }
    expect(createPuddleReflectionTexture(scene, 'reflection', plan, { geometry, track: { trees, scenery }, environment: 'cityscape', night: false, maxSize: 512 })).toBe('reflection')
    expect(drawImage.mock.calls.map(call => call.slice(1, 5))).toEqual(expectedCells)
    expect(context.rotate.mock.calls).toEqual([
      ...trees.map(() => [Math.PI / 4]),
      ...roofs.map(prop => [prop.rotation === 180 ? 3 * Math.PI / 2 : 3 * Math.PI / 4]),
      [Math.PI / 2],
    ])
    expect(context.scale).not.toHaveBeenCalled()
  })

  it.each([
    ['grass', { kind: 'forest', feature: 'tree' }],
    ['cityscape', { kind: 'city-downtown', feature: 'downtown-block' }],
    ['desert', { kind: 'desert-strip', feature: 'casino' }],
    ['kids-room', { kind: 'kids-bricks', feature: 'brick-tower' }],
  ] as const satisfies readonly (readonly [TrackEnvironmentId, Pick<ZoneItem, 'kind' | 'feature'>])[])(
    'reflects nearby %s zone artwork and skips zones far from the road', (environment, definition) => {
      const geometry = buildTrackGeometry({ routeKind: 'point-to-point', terrain: { cellSize: 32, cells: [] },
        points: [{ x: 0, y: 0, surface: 'street' }, { x: 600, y: 0, surface: 'street' }] })
      const nearby: ZoneItem = { ...definition, x: 220, y: 80, size: 64, phase: 0, variant: 0, angle: Math.PI / 6 }
      const distant: ZoneItem = { ...nearby, x: 220, y: 1000 }
      const { drawImage, context, scene } = reflectionScene()
      const plan = { origin: { x: 0, y: -120 }, extent: { x: 600, y: 120 }, width: 600, height: 120 }

      createZoneStamp.mockClear()
      expect(createPuddleReflectionTexture(scene, 'zone-reflection', plan, {
        geometry, track: { trees: [], scenery: [] }, environment, night: true, maxSize: 512, zoneItems: [nearby, distant],
      })).toBe('zone-reflection')

      expect(createZoneStamp).toHaveBeenCalledOnce()
      expect(createZoneStamp).toHaveBeenCalledWith(nearby, true, 0)
      expect(drawImage).toHaveBeenCalledOnce()
      expect(context.rotate).toHaveBeenCalledWith(nearby.feature === 'tree' ? 0 : nearby.angle)
      expect(drawImage).toHaveBeenCalledWith({ zoneStamp: true }, -48, -48, 96, 96)
    },
  )
})
