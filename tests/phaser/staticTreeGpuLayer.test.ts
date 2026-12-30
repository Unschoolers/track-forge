import { describe, expect, it, vi } from 'vitest'
import Phaser from 'phaser'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { TerrainElevation } from '@/phaser/rendering/terrainElevation'
import { buildTreePresentation, raceTreeCanopyTint, renderStaticTreeCanopies, renderTrees, type TreePrimitive } from '@/phaser/rendering/treeRenderer'
import { raceTreeSpriteKind } from '@/presentation/environments/sceneryBitmapArt'

vi.mock('phaser', () => ({
  default: {
    Scene: class {
      add = { graphics: () => ({ scene: this, clear: vi.fn(), fillStyle: vi.fn() }) }
    },
  },
}))

function treeScene(add: object) {
  const scene = new Phaser.Scene()
  Object.assign(scene.add, add)
  return scene
}

function treeGraphics(scene: Phaser.Scene, depth = 1, fillEllipse = vi.fn()) {
  return Object.assign(scene.add.graphics(), { depth, fillEllipse })
}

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
    const scene = treeScene({ spriteGPULayer })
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

function elevatedTrack() {
  const hill = (row: number) => Array.from({ length: 25 }, (_, index) => ({
    kind: 'hill' as const, level: 2 as const, column: 2 + index % 5, row: row + Math.floor(index / 5),
  }))
  const path = buildTrackGeometry({
    routeKind: 'point-to-point',
    points: [{ x: -300, y: 0, surface: 'street' }, { x: 300, y: 0, surface: 'street' }],
    terrain: { cellSize: 32, cells: [...hill(6), ...hill(38)] },
  }).path
  return { terrainSurface: path.terrainSurface, elevation: new TerrainElevation(path) }
}

function treeGpuLayer() {
  type Member = Partial<Phaser.Types.GameObjects.SpriteGPULayer.Member>
  const members: Member[] = []
  return {
    members,
    get memberCount() { return members.length },
    addMember: (member: Member) => members.push({ ...member }),
    editMember: vi.fn((index: number, member: Member) => { members[index] = { ...member } }),
    setDepth: vi.fn().mockReturnThis(),
  }
}

function elevationRenderer() {
  const canopy = treeGpuLayer()
  const shadow = treeGpuLayer()
  const ellipse = vi.fn((x: number, y: number, ..._appearance: number[]) => ({
    x, y, visible: true,
    setDepth: vi.fn().mockReturnThis(),
    setSmoothness: vi.fn().mockReturnThis(),
    setVisible(visible: boolean) { this.visible = visible },
    setPosition: vi.fn(),
  }))
  const overlay = { visible: true, setDepth: vi.fn().mockReturnThis(), add: vi.fn(),
    setVisible(visible: boolean) { this.visible = visible },
  }
  const spriteGPULayer = vi.fn((texture: string) => texture === 'tree' ? canopy : shadow)
  const fillEllipse = vi.fn()
  const scene = treeScene({ spriteGPULayer, ellipse, container: vi.fn(() => overlay) })
  const graphics = treeGraphics(scene, 1, fillEllipse)
  return { graphics, canopy, shadow, ellipse, fillEllipse, overlay }
}

const hillTree = { x: 128, y: 256, rotation: 45, season: 'autumn' as const }
const plainTree = { x: -96, y: 256 }
const nearHill = { centerX: 50, centerY: 200, width: 400, height: 400, zoom: 1, rotation: Math.PI / 6 }

describe('camera-projected race tree members', () => {
  it('requires no camera updates for a level tree beside raised terrain', () => {
    const { graphics, fillEllipse, ellipse } = elevationRenderer()
    const update = renderTrees(graphics, [plainTree], true, { staticGpuBatch: true, ...elevatedTrack() })

    expect(update).toBeUndefined()
    expect(fillEllipse).toHaveBeenCalledTimes(1)
    expect(ellipse).not.toHaveBeenCalled()
  })

  it.each(['grass', 'cityscape', 'desert', 'kids-room'] as const)('projects GPU tree shadows onto their %s receivers', environment => {
    const { graphics, canopy, shadow } = elevationRenderer()
    const options = { ...elevatedTrack(), environment }
    // The last projected cell ends at x=288. Its crown moves, its shadow lands on flat ground.
    const edgeTree = { x: 287, y: 256 }
    const trees = [plainTree, hillTree, edgeTree, { x: 128, y: 1280 }]
    const update = renderTrees(graphics, trees, false, { staticGpuBatch: true, ...options })
    const originalCanopy = canopy.members[1]
    const originalShadow = shadow.members[1]
    if (!update || typeof originalShadow?.x !== 'number' || typeof originalShadow.y !== 'number') {
      throw new Error('Missing elevated GPU tree or shadow')
    }
    const crownAnchor = options.elevation.anchor(hillTree.x, hillTree.y)
    const shadowAnchor = options.elevation.anchor(originalShadow.x, originalShadow.y)
    crownAnchor.project(nearHill.centerX, nearHill.centerY)
    shadowAnchor.project(nearHill.centerX, nearHill.centerY)

    update(nearHill)

    expect(canopy.editMember.mock.calls.map(([index]) => index)).toEqual([1, 2])
    expect(shadow.editMember.mock.calls.map(([index]) => index)).toEqual([1])
    expect(canopy.members[1]).toEqual({ ...originalCanopy, x: crownAnchor.x, y: crownAnchor.y })
    expect(shadow.members[1]).toEqual({ ...originalShadow, x: shadowAnchor.x, y: shadowAnchor.y })
    expect(shadowAnchor.x - originalShadow.x).not.toBe(crownAnchor.x - hillTree.x)

    update(nearHill)
    expect(canopy.editMember).toHaveBeenCalledTimes(2)
    expect(shadow.editMember).toHaveBeenCalledTimes(1)
    update({ ...nearHill, centerY: 1200 })
    expect(canopy.editMember.mock.lastCall?.[0]).toBe(3)
    expect(shadow.editMember.mock.lastCall?.[0]).toBe(3)
  })

  it('moves and culls the raised night ellipse while keeping level shadows in the original graphics', () => {
    const { graphics, ellipse, fillEllipse, overlay } = elevationRenderer()
    const options = elevatedTrack()
    const trees = [plainTree, hillTree]
    const update = renderTrees(graphics, trees, true, { staticGpuBatch: true, ...options })
    const receiver = buildTreePresentation(trees, true, options.terrainSurface).filter(tree => tree.layer === 'shadow')[1]
    if (!update || !receiver) throw new Error('Missing elevated night shadow')
    const anchor = options.elevation.anchor(receiver.x, receiver.y)
    anchor.project(nearHill.centerX, nearHill.centerY)

    update(nearHill)

    expect(fillEllipse).toHaveBeenCalledTimes(1)
    expect(ellipse).toHaveBeenCalledWith(receiver.x, receiver.y, receiver.radiusX * 2, receiver.radiusY * 2, receiver.color, receiver.alpha)
    expect(ellipse.mock.results[0]?.value.setPosition).toHaveBeenCalledWith(anchor.x, anchor.y)
    expect(overlay.visible).toBe(true)
    update({ ...nearHill, centerY: 2200 })
    expect(overlay.visible).toBe(false)
    expect(fillEllipse).toHaveBeenCalledTimes(1)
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
      const scene = treeScene({ spriteGPULayer })
      const fillEllipse = vi.fn()
      const graphics = treeGraphics(scene, 1, fillEllipse)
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
    const scene = treeScene({ image: vi.fn(() => sprite) })
    const graphics = treeGraphics(scene)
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
    const scene = treeScene({ spriteGPULayer })
    const tree = { x: 24, y: 32, season: 'autumn' as const, scale: 0.5, rotation }
    renderTrees(treeGraphics(scene, 1), [tree], false, { staticGpuBatch: true, canopyGraphics: treeGraphics(scene, 2) })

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
