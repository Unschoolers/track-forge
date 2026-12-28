import { describe, expect, it, vi } from 'vitest'

vi.mock('@/presentation/environments/sceneryBitmapArt', async importOriginal => ({
  ...await importOriginal<typeof import('@/presentation/environments/sceneryBitmapArt')>(),
  getSceneryAtlas: vi.fn(() => undefined),
}))
vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  getMeadowBitmapArt: () => undefined,
}))
vi.mock('@/phaser/rendering/sceneryAtlasTexture', () => ({
  registerSceneryAtlas: () => 'tree',
}))
vi.mock('@/phaser/rendering/sceneryShadowAtlas', async importOriginal => ({
  ...await importOriginal<typeof import('@/phaser/rendering/sceneryShadowAtlas')>(),
  registerShadowAtlas: () => 'shadow',
}))

import { buildTreePresentation, renderTrees } from '@/phaser/rendering/treeRenderer'
import { getSceneryAtlas, raceTreeSpriteKind, type SceneryAtlasSource } from '@/presentation/environments/sceneryBitmapArt'

describe('tree renderer viewport refresh', () => {
  it('replaces prior shadow commands when the visible tree window changes', () => {
    let commands: number[][] = []
    let clearCount = 0
    const graphics = {
      depth: 1,
      scene: {},
      clear() {
        clearCount += 1
        commands = []
      },
      fillStyle() {},
      fillEllipse(x: number, y: number, width: number, height: number) {
        commands.push([x, y, width, height])
      },
    }

    renderTrees(graphics as never, [{ x: 50, y: 50 }], false, { terrainSurface: undefined, environment: 'desert', viewBounds: {
      left: 0, top: 0, right: 100, bottom: 100,
    } })
    expect(commands).toHaveLength(3)

    renderTrees(graphics as never, [{ x: 50, y: 50 }, { x: 500, y: 500 }], false, { terrainSurface: undefined, environment: 'desert', viewBounds: {
      left: 450, top: 450, right: 550, bottom: 550,
    } })

    expect(clearCount).toBe(2)
    expect(commands).toHaveLength(3)
    expect(commands.every(([x]) => x !== undefined && x > 450)).toBe(true)
  })

})

it('renders race tree shadows below cars and vector canopy above cars without changing editor rendering', () => {
  const graphics = () => ({ depth: 1, scene: {}, clear: vi.fn(), fillStyle: vi.fn(), fillEllipse: vi.fn() })
  const shadows = graphics()
  const canopies = graphics()
  renderTrees(shadows as never, [{ x: 50, y: 50 }], false, { terrainSurface: undefined, environment: 'desert', viewBounds: undefined, staticGpuBatch: false, canopyGraphics: canopies as never })
  expect(shadows.fillEllipse).toHaveBeenCalledTimes(1)
  expect(canopies.fillEllipse).toHaveBeenCalledTimes(2)
  renderTrees(shadows as never, [{ x: 50, y: 50 }], true, { terrainSurface: undefined, environment: 'desert' })
  expect(shadows.fillEllipse).toHaveBeenCalledTimes(4)
})

it('keeps every canopy on its higher layer than preview and committed shadows', () => {
  const graphics = () => ({ depth: 1, scene: {}, clear: vi.fn(), fillStyle: vi.fn(), fillEllipse: vi.fn() })
  const shadows = graphics()
  const canopies = graphics()
  renderTrees(shadows as never, [{ x: 50, y: 50 }], false, { terrainSurface: undefined, environment: 'desert', viewBounds: undefined, staticGpuBatch: false, canopyGraphics: canopies as never })
  expect(shadows.fillEllipse).toHaveBeenCalledTimes(1)
  expect(canopies.fillEllipse).toHaveBeenCalledTimes(2)
})

it('keeps the rotated cast silhouette grounded beneath the seasonal crown', () => {
  const tree = { x: 40, y: 70, rotation: 60, season: 'autumn' as const }
  const primitives = buildTreePresentation([tree], false, undefined, undefined, { bitmapShadow: true })
  const shadow = primitives.find(item => item.layer === 'shadow')
  const canopy = primitives.find(item => item.layer === 'canopy')
  if (!shadow || !canopy) throw new Error('Missing tree silhouette')

  expect(shadow.season).toBe(tree.season)
  expect(shadow.rotation).toBeCloseTo(Math.PI / 3)
  expect(shadow.x).toBeGreaterThan(tree.x)
  expect(shadow.y).toBeGreaterThan(tree.y)
  expect(shadow.radiusX).toBeCloseTo(shadow.radiusY)
  expect(Math.hypot(shadow.x - tree.x, shadow.y - tree.y)).toBeLessThan(shadow.radiusX)
  expect(shadow.radiusX).toBeLessThan(canopy.radiusX)
})

it('keeps a rotated canopy shadow when its extended edge reaches the view', () => {
  const primitives = buildTreePresentation(
    [{ x: 40, y: 70, rotation: 45 }], false, undefined,
    { left: 145, right: 149, top: 95, bottom: 105 }, { bitmapShadow: true },
  )
  expect(primitives.map(item => item.layer)).toContain('shadow')
})

it('keeps a dragged tree and its shadow on the original artwork despite preview coordinates', () => {
  const tree = { x: 50, y: 50, season: 'autumn' as const }
  const original = raceTreeSpriteKind(tree)
  const moved = Array.from({ length: 20 }, (_, index) => ({ ...tree, x: tree.x + index + 1 }))
    .find(candidate => raceTreeSpriteKind(candidate) !== original)
  if (!moved) throw new Error('Expected a different art selection after dragging')

  const atlas = { id: 'shared', source: {} as HTMLImageElement, columns: 1, kinds: ['tree'] } satisfies SceneryAtlasSource
  vi.mocked(getSceneryAtlas).mockReturnValueOnce(atlas)
  const sprite = {
    setTexture: vi.fn().mockReturnThis(), setPosition: vi.fn().mockReturnThis(), setDepth: vi.fn().mockReturnThis(),
    setDisplaySize: vi.fn().mockReturnThis(), setRotation: vi.fn().mockReturnThis(), setAlpha: vi.fn().mockReturnThis(),
    setVisible: vi.fn().mockReturnThis(),
  }
  const graphics = { depth: 1, clear: vi.fn(), scene: { add: { image: vi.fn(() => sprite) } } }
  renderTrees(graphics as never, [moved], false, { artworkFor: () => original })

  expect(sprite.setTexture.mock.calls).toEqual([['shadow', original], ['tree', original]])
  expect(sprite.setPosition).toHaveBeenLastCalledWith(moved.x, moved.y)
})
