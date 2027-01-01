import type Phaser from 'phaser'
import { describe, expect, it, vi } from 'vitest'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { boundsVisible, renderRoadRibbon } from '@/phaser/rendering/roadRibbonRenderer'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { createRaceBitmapAtlas } from '@/phaser/rendering/raceBitmapAtlas'
import { raceBoundsVisibility } from '@/phaser/rendering/raceTileVisibility'
import { buildStartLineTiles } from '@/phaser/rendering/curbRenderer'
import { ROAD_MARKINGS_DEPTH } from '@/phaser/rendering/meadowBitmapRenderer'
import { renderRoadTransitions } from '@/phaser/rendering/trackCues'
import { buildRoadDecorations } from '@/presentation/roadDecorations'
import { circuitEdgePaintStyle, usesCircuitEdgePaint } from '@/presentation/environments/circuitEdgePaint'
import { roadColorsForEnvironment } from '@/presentation/environments/roadMaterials'
import { splitStage } from '../fixtures/splitStage'
import {
  renderRaceTrackGeometryBase,
  renderTrackGeometryBase,
  renderTrackStartGridPreview,
} from '@/phaser/rendering/trackRenderer'

vi.mock('phaser', () => ({
  default: {
    Display: {
      Color: { HexStringToColor: (hex: string) => ({ color: Number.parseInt(hex.slice(1), 16) }) },
    },
  },
}))

vi.mock('@/phaser/rendering/raceBitmapAtlas', () => ({ createRaceBitmapAtlas: vi.fn() }))

class RecordingGraphics {
  readonly paints: (string | number)[][] = []
  depth = 0
  visible = true
  private fillColor = 0
  private fillAlpha = 1
  private stroke: number[] = []
  private path: (string | number)[] = []
  private transformDepth = 0

  setDepth(depth: number) {
    this.depth = depth
    return this
  }

  setVisible(visible: boolean) {
    this.visible = visible
    return this
  }

  fillStyle(color: number, alpha: number) {
    this.fillColor = color
    this.fillAlpha = alpha
  }

  lineStyle(width: number, color: number, alpha: number) {
    this.stroke = [width, color, alpha]
  }

  fillTriangle(...coordinates: number[]) {
    this.paints.push(['triangle', this.fillColor, this.fillAlpha, ...coordinates])
  }

  lineBetween(x1: number, y1: number, x2: number, y2: number) {
    this.paints.push(['line', ...this.stroke, x1, y1, x2, y2])
  }
  save() {
    this.transformDepth++
    this.paints.push(['save'])
  }

  restore() {
    if (this.transformDepth === 0) throw new Error('Unbalanced graphics restore')
    this.transformDepth--
    this.paints.push(['restore'])
  }

  translateCanvas(x: number, y: number) {
    this.paints.push(['translate', x, y])
  }

  rotateCanvas(angle: number) {
    this.paints.push(['rotate', angle])
  }

  fillRoundedRect(x: number, y: number, width: number, height: number, radius: number) {
    this.paints.push(['roundedRect', this.fillColor, this.fillAlpha, x, y, width, height, radius])
  }

  fillCircle(x: number, y: number, radius: number) {
    this.paints.push(['circle', this.fillColor, this.fillAlpha, x, y, radius])
  }

  beginPath() { this.path = [] }
  moveTo(x: number, y: number) { this.path.push('move', x, y) }
  lineTo(x: number, y: number) { this.path.push('line', x, y) }
  closePath() { this.path.push('close') }
  fillPath() { this.paints.push(['fill', this.fillColor, this.fillAlpha, ...this.path]) }
  strokePath() { this.paints.push(['stroke', ...this.stroke, ...this.path]) }
}

function createRecordingScene() {
  const graphics: RecordingGraphics[] = []
  const scene = {
    events: { once: vi.fn() },
    add: {
      graphics() {
        const object = new RecordingGraphics()
        graphics.push(object)
        return object
      },
    },
  }
  return { scene: scene as unknown as Phaser.Scene, graphics }
}

function lineGeometry(halfLength: number) {
  return buildTrackGeometry({
    routeKind: 'point-to-point',
    points: [
      { x: -halfLength, y: -240, surface: 'street' },
      { x: halfLength, y: -240, surface: 'street' },
    ],
    terrain: EMPTY_TERRAIN,
  })
}

describe('race road ribbon culling', () => {
  it('blends both pavement and edges without submitting additional triangles', () => {
    const { path, ribbon } = buildTrackGeometry({
      routeKind: 'point-to-point',
      points: [
        { x: 0, y: 0, surface: 'street' },
        { x: 160, y: 0, surface: 'dirt' },
        { x: 320, y: 0, surface: 'ice' },
        { x: 480, y: 0, surface: 'ice' },
      ],
      terrain: EMPTY_TERRAIN,
    })
    const { scene, graphics } = createRecordingScene()
    renderRoadRibbon(scene.add.graphics(), path, ribbon, true, { environmentId: 'cityscape' })

    const triangles = graphics[0]?.paints.filter(([kind]) => kind === 'triangle') ?? []
    const passTriangles = (ribbon.length - 1) * 2
    expect(triangles).toHaveLength(passTriangles * 2)
    const edgeColors = new Set(triangles.slice(0, passTriangles).map(([, color]) => color))
    const roadColors = new Set(triangles.slice(passTriangles).map(([, color]) => color))
    expect(edgeColors.size).toBeGreaterThan(3)
    expect(roadColors.size).toBeGreaterThan(3)
    expect(roadColors).toContain(0x293741)
    expect(roadColors).toContain(0x454947)
    expect(roadColors).toContain(0x426f83)
  })

  it.each([true, false])('omits the yellow centre markings on split and unsplit circuits (split=%s)', split => {
    const stage = splitStage()
    const start = stage.points[0]
    if (!start) throw new Error('Expected a start point')
    const geometry = buildTrackGeometry({
      ...stage,
      routeKind: 'circuit',
      splits: split ? stage.splits ?? [] : [],
      points: [...stage.points, { x: 1600, y: 600, surface: 'street' }, { x: 0, y: 600, surface: 'street' }, start],
    })
    expect(geometry.path.closed).toBe(true)
    expect(geometry.path.splits?.length ?? 0).toBe(split ? 1 : 0)
    expect(usesCircuitEdgePaint('grass')).toBe(true)
    vi.mocked(createRaceBitmapAtlas).mockReturnValueOnce({
      render: vi.fn(), warmVisible: vi.fn(), destroy: vi.fn(), coverage: () => [],
    })
    const { scene, graphics } = createRecordingScene()
    renderRaceTrackGeometryBase(scene, geometry, false, 'grass')
    const yellow = Number.parseInt(roadColorsForEnvironment('street').stripe.slice(1), 16)
    const hasCentreMarkings = graphics.some(object => object.paints.some(([kind, , color]) => kind === 'stroke' && color === yellow))
    expect(hasCentreMarkings).toBe(false)
  })

  it.each(['grass', 'desert', 'cityscape', 'kids-room'] as const)(
    'keeps %s centre marking policy aligned in the editor, vector fallback and race atlas', environment => {
      const geometry = lineGeometry(200)
      const stripe = Number.parseInt(roadColorsForEnvironment('street', environment).stripe.slice(1), 16)
      const dashWidth = environment === 'kids-room' ? 3 : 2.2
      const expected = environment !== 'grass' && environment !== 'desert'
      const { color: edgeColor, alpha: edgeAlpha } = circuitEdgePaintStyle(false)
      const hasCentre = (graphics: readonly RecordingGraphics[]) =>
        graphics.some(object => object.paints.some(([kind, width, color]) =>
          kind === 'stroke' && width === dashWidth && color === stripe))
      const hasEdge = (graphics: readonly RecordingGraphics[]) =>
        graphics.some(object => object.paints.some(([kind, color, alpha]) =>
          kind === 'triangle' && color === edgeColor && alpha === edgeAlpha))
      const editor = createRecordingScene()
      renderTrackGeometryBase(editor.scene.add.graphics(), geometry, false, environment)
      expect(hasCentre(editor.graphics)).toBe(expected)
      expect(hasEdge(editor.graphics)).toBe(!expected)
      const fallback = createRecordingScene()
      renderRaceTrackGeometryBase(fallback.scene, geometry, false, environment)
      expect(hasCentre(fallback.graphics)).toBe(expected)
      expect(hasEdge(fallback.graphics)).toBe(!expected)
      vi.mocked(createRaceBitmapAtlas).mockReturnValueOnce({
        render: vi.fn(), warmVisible: vi.fn(), destroy: vi.fn(), coverage: () => [],
      })
      const atlas = createRecordingScene()
      renderRaceTrackGeometryBase(atlas.scene, geometry, false, environment, { surface: 'snow' })
      expect(hasCentre(atlas.graphics)).toBe(expected)
      expect(hasEdge(atlas.graphics)).toBe(false) // Atlas owns edge paint, not a duplicate vector layer.
    },
  )

  it.each([120, 1800])('uses the complete road atlas without duplicate ribbon graphics (halfLength=%s)', halfLength => {
    const bitmap = { render: vi.fn(), warmVisible: vi.fn(), destroy: vi.fn(), coverage: () => [] }
    vi.mocked(createRaceBitmapAtlas).mockReturnValueOnce(bitmap)
    const { scene, graphics } = createRecordingScene()
    const update = renderRaceTrackGeometryBase(scene, lineGeometry(halfLength), false)
    expect(update?.bitmap).toBe(bitmap)
    expect(graphics.length).toBeGreaterThan(0)
    expect(graphics.every(object => object.depth === ROAD_MARKINGS_DEPTH)).toBe(true)
    const view = { centerX: 0, centerY: -240, width: 640, height: 480, zoom: 1, rotation: 0 }
    update?.(view)
    expect(bitmap.render).toHaveBeenCalledOnce()
  });

  it.each([false, true])('never covers the textured crossing with an opaque marking polygon (night=%s)', night => {
    vi.mocked(createRaceBitmapAtlas).mockReturnValueOnce({
      render: vi.fn(), warmVisible: vi.fn(), destroy: vi.fn(), coverage: () => [],
    })
    const geometry = buildTrackGeometry({
      points: [
        { x: -1700, y: -830, surface: 'street', curve: 'corner' },
        { x: 1600, y: 1110, surface: 'street', curve: 'corner' },
        { x: 1750, y: -946, surface: 'street', curve: 'corner' },
        { x: -1660, y: 821, surface: 'street', curve: 'corner' },
        { x: -1700, y: -830, surface: 'street', curve: 'corner' },
      ],
      terrain: EMPTY_TERRAIN,
      start: { ratio: 0.12, reversed: false },
    })
    const junction = geometry.path.crossings.find(crossing => crossing.upperSegment === null)
    if (!junction) throw new Error('Expected at-grade crossing')
    const { scene, graphics } = createRecordingScene()
    expect(renderRaceTrackGeometryBase(scene, geometry, night, 'grass', { surface: 'snow' })?.bitmap).toBeDefined()
    const fills = graphics.flatMap(object => object.paints).filter(([kind]) => kind === 'fill')
    const [first, ...rest] = junction.polygon
    const footprint = ['move', first.x, first.y, ...rest.flatMap(point => ['line', point.x, point.y]), 'close']
    expect(fills.map(paint => paint.slice(3))).not.toContainEqual(footprint)
    // The legitimate start line is still rendered.
    expect(fills.length).toBeGreaterThanOrEqual(8)
  })

  it('bakes atlas-backed toy curbs in texture-local coordinates and releases their textures on shutdown', () => {
    vi.mocked(createRaceBitmapAtlas).mockReturnValueOnce({
      render: vi.fn(), warmVisible: vi.fn(), destroy: vi.fn(), coverage: () => [],
    })
    const geometry = buildTrackGeometry({
      points: [
        { x: 1_000, y: 2_000, surface: 'street' },
        { x: 1_300, y: 2_000, surface: 'street' },
        { x: 1_300, y: 2_300, surface: 'street' },
        { x: 1_000, y: 2_300, surface: 'street' },
        { x: 1_000, y: 2_000, surface: 'street' },
      ],
      terrain: EMPTY_TERRAIN,
    })
    const textures = new Map<string, { firstPaint: readonly (string | number)[] | undefined; width: number; height: number }>()
    const images: { x: number; y: number; key: string; object: RecordingGraphics }[] = []
    const removed = vi.fn()
    const onShutdown = vi.fn()
    const scene = {
      add: {
        graphics: () => {
          const graphics = new RecordingGraphics()
          return Object.assign(graphics, {
            generateTexture(key: string, width: number, height: number) {
              textures.set(key, { firstPaint: graphics.paints[0], width, height })
            },
            destroy: vi.fn(),
          })
        },
        image: (x: number, y: number, key: string) => {
          const object = Object.assign(new RecordingGraphics(), { setOrigin: () => object })
          images.push({ x, y, key, object })
          return object
        },
      },
      events: { once: onShutdown },
      textures: { exists: (key: string) => textures.has(key), remove: removed },
    }
    const update = renderRaceTrackGeometryBase(scene as unknown as Phaser.Scene, geometry, false, 'kids-room')
    expect(images.length).toBeGreaterThan(0)
    for (const { x, y, key, object } of images) {
      const texture = textures.get(key)
      expect(texture?.firstPaint).toEqual(['translate', -x, -y])
      expect(texture?.width).toBeLessThanOrEqual(2_048)
      expect(texture?.height).toBeLessThanOrEqual(2_048)
      expect(object.depth).toBe(ROAD_MARKINGS_DEPTH)
    }
    const outside = { centerX: 0, centerY: 0, width: 400, height: 400, zoom: 1, rotation: 0 }
    const padded = { left: 900, right: 1400, top: 1900, bottom: 2400 }
    update?.(outside, padded)
    expect(images.every(({ object }) => object.visible)).toBe(true)
    // Keep the original padded window for baked toy curb sprites, not the
    // tighter per-frame vector-marking cull.
    update?.refresh?.(outside, padded)
    expect(images.every(({ object }) => object.visible)).toBe(true)
    update?.(outside)
    expect(images.every(({ object }) => !object.visible)).toBe(true)
    expect(onShutdown).toHaveBeenCalledWith('shutdown', expect.any(Function))
    onShutdown.mock.calls[0]?.[1]()
    expect(removed.mock.calls).toEqual(images.map(({ key }) => [key]))
  })

  it.each([false, true])('keeps the original paint order at a circuit crossing (night=%s)', (night) => {
    const geometry = buildTrackGeometry({
      points: [
        { x: -1700, y: -830, surface: 'street', curve: 'corner' },
        { x: 1600, y: 1110, surface: 'dirt', curve: 'corner' },
        { x: 1750, y: -946, surface: 'ice', curve: 'corner' },
        { x: -1660, y: 821, surface: 'street', curve: 'corner' },
        { x: -1700, y: -830, surface: 'street', curve: 'corner' },
      ],
      terrain: EMPTY_TERRAIN,
      start: { ratio: 0.12, reversed: true },
    })
    expect(geometry.path.closed).toBe(true)
    expect(geometry.path.crossings.some(({ upperSegment }) => upperSegment === null)).toBe(true)
    const base = new RecordingGraphics()
    renderTrackGeometryBase(base as unknown as Phaser.GameObjects.Graphics, geometry, night)
    renderRoadTransitions(base as unknown as Phaser.GameObjects.Graphics, geometry.path, night)

    const { scene, graphics } = createRecordingScene()
    expect(renderRaceTrackGeometryBase(scene, geometry, night)).toBeTypeOf('function')
    expect(graphics.every(({ depth }) => depth === WORLD_RENDER_DEPTH.road)).toBe(true)
    expect(graphics.flatMap(({ paints }) => paints)).toEqual(base.paints)
  })

  it.each(['grass', 'desert', 'cityscape', 'kids-room'] as const)(
    'draws %s road material detail in the same order across small and batched ribbons', (environment) => {
      const geometry = buildTrackGeometry({
        points: [
          { x: -1800, y: -800, surface: 'street', curve: 'corner' },
          { x: 1600, y: 1100, surface: 'dirt', curve: 'corner' },
          { x: 1850, y: -930, surface: 'ice', curve: 'corner' },
          { x: -1720, y: 850, surface: 'street', curve: 'corner' },
          { x: -1800, y: -800, surface: 'street', curve: 'corner' },
        ],
        terrain: EMPTY_TERRAIN,
        start: { ratio: 0.1, reversed: false },
      })
      const direct = new RecordingGraphics()
      renderTrackGeometryBase(direct as unknown as Phaser.GameObjects.Graphics, geometry, false, environment)
      renderRoadTransitions(direct as unknown as Phaser.GameObjects.Graphics, geometry.path, false)
      const { scene, graphics } = createRecordingScene()
      const update = renderRaceTrackGeometryBase(scene, geometry, false, environment)
      expect(update).toBeTypeOf('function')
      expect(graphics.flatMap(({ paints }) => paints)).toEqual(direct.paints)
      expect(graphics.some(({ paints }) => paints.some(([kind]) => kind === 'line'))).toBe(true)
      const commands = direct.paints
      const count = (kind: string) => commands.filter(([command]) => command === kind).length
      if (environment === 'kids-room') {
        expect(count('roundedRect')).toBeGreaterThan(0)
        expect(count('circle')).toBeGreaterThan(0)
        expect(count('save')).toBeGreaterThan(0)
        expect(count('restore')).toBe(count('save'))
      } else {
        expect(count('roundedRect')).toBe(0)
        expect(count('circle')).toBe(0)
      }
    },
  )

  it('skips most ribbon triangles on a long stage and restores batches as the camera moves', () => {
    const geometry = lineGeometry(2400)
    const { scene, graphics } = createRecordingScene()
    const update = renderRaceTrackGeometryBase(scene, geometry, false)
    if (!update) throw new Error('Expected batched road ribbon')
    const ribbon = graphics.slice(0, -1)
    const markings = graphics.at(-1)
    const view = { centerX: -1450, centerY: -240, width: 1024, height: 768, zoom: 1.2, rotation: 0.35 }
    const countTriangles = (batches: readonly RecordingGraphics[]) =>
      batches.reduce((count, batch) => count + batch.paints.length, 0)

    update(view)
    const firstBatches = ribbon.filter(({ visible }) => visible)
    expect(countTriangles(firstBatches)).toBeGreaterThan(0)
    expect(countTriangles(firstBatches)).toBeLessThan(countTriangles(ribbon) / 3)
    expect(markings?.visible).toBe(true)

    update({ ...view, centerX: 1450 })
    expect(firstBatches.every(({ visible }) => !visible)).toBe(true)
    expect(ribbon.some(({ visible }) => visible)).toBe(true)

    update(view)
    expect(ribbon.filter(({ visible }) => visible)).toEqual(firstBatches)
    update({ ...view, zoom: Number.NaN })
    expect(ribbon.every(({ visible }) => visible)).toBe(true)
  })

  it('keeps a phone-sized window from replaying most dashes on a short course', () => {
    vi.mocked(createRaceBitmapAtlas).mockReturnValueOnce({
      render: vi.fn(), warmVisible: vi.fn(), destroy: vi.fn(), coverage: () => [],
    })
    const { scene, graphics } = createRecordingScene()
    const update = renderRaceTrackGeometryBase(scene, lineGeometry(1400), false, 'cityscape')
    const view = { centerX: -900, centerY: -240, width: 411, height: 891, zoom: 1.18, rotation: 0 }
    const dashes = () => graphics.filter(g => g.visible).flatMap(g => g.paints).filter(([kind, width]) => kind === 'stroke' && width === 2.2)
    const all = dashes()
    update?.(view)
    const first = dashes()
    expect(first.length).toBeGreaterThan(0)
    expect(first.length).toBeLessThan(all.length / 2)
    update?.({ ...view, centerX: 900 })
    expect(dashes().some(dash => first.includes(dash))).toBe(false)
    update?.(view)
    expect(dashes()).toEqual(first)
  })

  it('reculls static markings as camera rotation and zoom change without rebinding the atlas', () => {
    const bitmap = { render: vi.fn(), warmVisible: vi.fn(), destroy: vi.fn(), coverage: () => [] }
    vi.mocked(createRaceBitmapAtlas).mockReturnValueOnce(bitmap)
    const { scene, graphics } = createRecordingScene()
    const update = renderRaceTrackGeometryBase(scene, lineGeometry(1400), false, 'cityscape')
    if (!update?.refresh) throw new Error('Expected precise atlas marking culling')
    const view = { centerX: 0, centerY: -240, width: 411, height: 891, zoom: 1.02, rotation: 0 }
    const dashes = () => graphics.filter(g => g.visible).flatMap(g => g.paints).filter(([kind, width]) => kind === 'stroke' && width === 2.2)
    update(view, { left: -2000, top: -1000, right: 2000, bottom: 1000 })
    const first = dashes()
    expect(first.length).toBeGreaterThan(0)
    update.refresh({ ...view, rotation: Math.PI / 2 })
    expect(dashes().length).toBeGreaterThan(first.length)
    expect(first.every(dash => dashes().includes(dash))).toBe(true)
    update.refresh({ ...view, zoom: 2.4 })
    expect(dashes().length).toBeLessThan(first.length)
    update.refresh(view)
    expect(dashes()).toEqual(first)
    expect(bitmap.render).toHaveBeenCalledTimes(4)
  })

  it('checks only nearby markings between window changes and restores each stage gate independently', () => {
    vi.mocked(createRaceBitmapAtlas).mockReturnValueOnce({
      render: vi.fn(), warmVisible: vi.fn(), destroy: vi.fn(), coverage: () => [],
    })
    const { scene, graphics } = createRecordingScene()
    const update = renderRaceTrackGeometryBase(scene, lineGeometry(5000), false, 'cityscape')
    if (!update?.refresh) throw new Error('Expected atlas visibility updates')
    const gates = () => graphics.filter(g => g.visible).flatMap(g => g.paints)
      .filter(([kind, width]) => kind === 'stroke' && width === 6).map(paint => paint[2])
    const start = { centerX: -5000, centerY: -240, width: 320, height: 600, zoom: 1, rotation: 0 }
    const window = { left: -5500, right: -4350, top: -700, bottom: 300 }
    update(start, window)
    expect(gates()).toEqual([0x38df9b])
    const moved = { ...start, centerX: -4750 }
    const visible = vi.fn(raceBoundsVisibility(moved))
    update.refresh(moved, window, visible)
    expect(gates()).toEqual([])
    expect(visible.mock.calls.length).toBeGreaterThan(0)
    expect(visible.mock.calls.length).toBeLessThan(graphics.length / 2)
    update.refresh({ ...moved, rotation: Math.PI / 2 }, window)
    expect(gates()).toEqual([0x38df9b])
    // The end of the stroke is still in frame even when its center is outside.
    update({ ...start, centerX: 5000, centerY: 89 }, { ...window, left: 4500, right: 5500, bottom: 500 })
    expect(gates()).toEqual([0xffd45c])
    update({ ...start, centerX: 0 })
    expect(gates()).toEqual([])
    update(start, window)
    expect(gates()).toEqual([0x38df9b])
    update.refresh({ ...start, zoom: Number.NaN }, window)
    expect(gates()).toEqual([0x38df9b, 0xffd45c])
    update.refresh(start, window)
    expect(gates()).toEqual([0x38df9b])
  })

  it('keeps the outermost checker corner on a bend and skips the entire start line away from the grid', () => {
    vi.mocked(createRaceBitmapAtlas).mockReturnValueOnce({
      render: vi.fn(), warmVisible: vi.fn(), destroy: vi.fn(), coverage: () => [],
    })
    const geometry = buildTrackGeometry({
      points: ([[0, 0], [900, 0], [900, 900], [0, 900], [0, 0]] as const)
        .map(([x, y]) => ({ x, y, surface: 'street', curve: 'corner' })),
      terrain: EMPTY_TERRAIN, start: { ratio: .25, reversed: true },
    })
    const tiles = buildStartLineTiles(geometry.path, geometry.start.ratio)
    const corner = tiles.flatMap(tile => tile.points).sort((a, b) => b.x - a.x)[0]
    if (!corner) throw new Error('Expected a checkered start line')
    const { scene, graphics } = createRecordingScene()
    const update = renderRaceTrackGeometryBase(scene, geometry, true, 'grass')
    if (!update?.refresh) throw new Error('Expected atlas visibility updates')
    const checks = () => graphics.filter(g => g.visible).flatMap(g => g.paints).filter(([kind]) => kind === 'fill')
    const edge = { centerX: corner.x + 159, centerY: corner.y, width: 320, height: 180, zoom: 1, rotation: 0 }
    const window = { left: -500, right: 1600, top: -500, bottom: 1600 }
    update(edge, window)
    const original = checks()
    expect(original).toHaveLength(8)
    update.refresh({ ...edge, zoom: 2 }, window)
    expect(checks()).toEqual([])
    update.refresh(edge, window)
    expect(checks()).toEqual(original)
  })

  it('culls distant markings and restores them when the camera moves', () => {
    const { scene, graphics } = createRecordingScene()
    const update = renderRaceTrackGeometryBase(scene, lineGeometry(5000), false, 'cityscape')
    if (!update) throw new Error('Expected batched road markings')
    const strokes = (objects: readonly RecordingGraphics[]) => objects.reduce(
      (sum, object) => sum + object.paints.filter(([kind]) => kind === 'stroke').length, 0,
    )
    const view = { centerX: -3500, centerY: -240, width: 844, height: 390, zoom: 1, rotation: 0 }
    const total = strokes(graphics)
    update(view)
    const first = graphics.filter(({ visible }) => visible)
    expect(strokes(first)).toBeLessThan(total / 2)
    update({ ...view, centerX: 3500 })
    expect(strokes(graphics.filter(({ visible }) => visible))).toBeLessThan(total / 2)
    update({ ...view, zoom: Number.NaN })
    expect(strokes(graphics.filter(({ visible }) => visible))).toBe(total)
  })

  it('keeps static road batches inside a padded visibility window until the camera exits it', () => {
    const { scene, graphics } = createRecordingScene()
    const update = renderRaceTrackGeometryBase(scene, lineGeometry(2400), false)
    if (!update) throw new Error('Expected batched road geometry')
    const road = graphics.slice(0, -1)
    // Camera is far from the road; the wider precomputed window overlaps the
    // middle section, so that section must remain rendered despite being
    // outside the current instantaneous viewport.
    const farView = { centerX: 0, centerY: 3000, width: 400, height: 200, zoom: 1, rotation: 0 }
    update(farView)
    expect(road.every(({ visible }) => !visible)).toBe(true)
    update(farView, { left: -500, right: 500, top: -500, bottom: 500 })
    expect(road.some(({ visible }) => visible)).toBe(true)
    update(farView)
    expect(road.every(({ visible }) => !visible)).toBe(true)
  })

  it('keeps batches visible when either set of bounds is invalid', () => {
    const viewport = { left: 0, top: 0, right: 10, bottom: 10 }
    expect(boundsVisible({ left: Number.NaN, top: 20, right: 30, bottom: 30 }, viewport)).toBe(true)
    expect(boundsVisible({ left: 30, top: 20, right: 20, bottom: 30 }, viewport)).toBe(true)
    expect(boundsVisible({ left: 20, top: 20, right: 30, bottom: 30 }, viewport)).toBe(false)
  })

  it('limits marking batches on very long roads', () => {
    const { scene, graphics } = createRecordingScene()
    const source = lineGeometry(2400)
    const points = Array.from({ length: 40 }, () => source.path.points).flat()
    const ribbon = Array.from({ length: 40 }, () => source.ribbon).flat()
    const geometry = { ...source, path: { ...source.path, points }, ribbon }
    expect(renderRaceTrackGeometryBase(scene, geometry, false)).toBeDefined()
    // At most 64 edge, 64 road, 64 material, 64 curb and 64
    // stripe batches, plus one marker layer.
    expect(graphics.length).toBeLessThanOrEqual(321)
  })

  it('keeps ramp approach cues outside the deck and culls them in bounded batches', () => {
    const points = Array.from({ length: 145 }, (_, index) => ({
      x: index * 80,
      y: 0,
      surface: 'street' as const,
      structure: index % 2 === 0 ? 'surface' as const : 'overpass' as const,
    }))
    const geometry = buildTrackGeometry({ points, terrain: EMPTY_TERRAIN, routeKind: 'point-to-point' })
    const { scene, graphics } = createRecordingScene()
    const update = renderRaceTrackGeometryBase(scene, geometry, true)
    if (!update) throw new Error('Expected bounded road cue batches')
    const cues = graphics.filter(({ paints }) => paints.some(([kind]) => kind === 'circle'))
    expect(cues.length).toBeGreaterThan(1)
    expect(cues.length).toBeLessThanOrEqual(64)

    const firstView = { centerX: 500, centerY: 0, width: 1_000, height: 400, zoom: 1, rotation: 0 }
    update(firstView)
    const firstVisible = cues.filter(({ visible }) => visible)
    expect(firstVisible.length).toBeGreaterThan(0)
    expect(firstVisible.length).toBeLessThan(cues.length)
    update({ ...firstView, centerY: 5_000 })
    expect(cues.every(({ visible }) => !visible)).toBe(true)
    update(firstView)
    expect(cues.filter(({ visible }) => visible)).toEqual(firstVisible)
  })

  it('leaves blank and open circuit drafts free of starting boxes', () => {
    const recording = createRecordingScene()
    const layer = recording.scene.add.graphics()
    const points = [{ x: 0, y: 0, surface: 'street' }, { x: 600, y: 0, surface: 'street' }] as const
    for (const draft of [[], points]) {
      const geometry = buildTrackGeometry({ points: draft, terrain: EMPTY_TERRAIN, routeKind: 'circuit' })
      renderTrackStartGridPreview(layer, geometry)
    }
    expect(recording.graphics[0]?.paints).toEqual([])
  })

  it('paints updated section decorations against the same geometry and culls the race batches', () => {
    const road = {
      routeKind: 'point-to-point',
      points: [-4500, -1500, 1500, 4500].map(x => ({ x, y: 0, surface: 'street' as const })),
      terrain: EMPTY_TERRAIN,
    } as const
    const geometry = buildTrackGeometry(road)
    const paintedPoints = road.points.map((point, index) =>
      index === 0 ? { ...point, decoration: 'crosswalk' as const } :
        index === 2 ? { ...point, decoration: 'cones-left' as const } : point,
    )
    const editor = createRecordingScene()
    renderTrackGeometryBase(editor.scene.add.graphics(), geometry, false, 'cityscape', { points: paintedPoints })
    const direct = editor.graphics[0]
    if (!direct) throw new Error('Expected a road layer')
    const findDash = (x: number) => direct.paints.some(([kind, width, , , command, start]) =>
      kind === 'stroke' && width === 2.2 && command === 'move' && typeof start === 'number' && Math.abs(start - x) < 100,
    )
    expect(findDash(-3000)).toBe(false)
    expect(findDash(0)).toBe(true)
    expect(findDash(3000)).toBe(true)

    const firstMark = buildRoadDecorations(geometry, paintedPoints, false)[0]?.polygons[0]
    if (!firstMark) throw new Error('Expected a road decoration')
    const [first, second, third, fourth] = firstMark.points
    if (!first || !second || !third || !fourth) throw new Error('Expected a decoration quad')
    const paint = [
      'triangle', firstMark.color, firstMark.alpha,
      first.x, first.y, second.x, second.y, third.x, third.y,
    ]
    expect(direct.paints).toContainEqual(paint)
    expect(direct.paints).toContainEqual([
      'triangle', firstMark.color, firstMark.alpha,
      first.x, first.y, third.x, third.y, fourth.x, fourth.y,
    ])

    const { scene, graphics } = createRecordingScene()
    const placeCone = vi.fn()
    const update = renderRaceTrackGeometryBase(scene, geometry, false, 'cityscape', {
      track: { points: paintedPoints }, placeCone,
    })
    expect(placeCone).toHaveBeenCalledWith(expect.objectContaining({ y: -34 }), Math.PI / 2)
    expect(direct.paints.some(([, color]) => color === 0xff661c)).toBe(true)
    expect(graphics.some(batch => batch.paints.some(([, color]) => color === 0xff661c))).toBe(false)
    if (!update) throw new Error('Expected batched decorations')
    const decorationBatch = graphics.find(object => object.paints.some(command =>
      command.length === paint.length && command.every((value, index) => value === paint[index]),
    ))
    if (!decorationBatch) throw new Error('Expected the same decoration paint in the race')
    const view = { centerX: first.x, centerY: first.y, width: 640, height: 480, zoom: 1, rotation: 0 }
    update(view)
    expect(decorationBatch.visible).toBe(true)
    update({ ...view, centerY: 5000 })
    expect(decorationBatch.visible).toBe(false)
  })

  it('uses the rotated, resized camera bounds', () => {
    const { scene, graphics } = createRecordingScene()
    const update = renderRaceTrackGeometryBase(scene, lineGeometry(2400), false)
    if (!update) throw new Error('Expected batched road ribbon')
    const ribbon = graphics.slice(0, -1)
    const view = { centerX: -1450, centerY: -840, width: 1600, height: 240, zoom: 1, rotation: 0 }

    update(view)
    expect(ribbon.every(({ visible }) => !visible)).toBe(true)
    const rotated = { ...view, rotation: Math.PI / 4 }
    update(rotated)
    expect(ribbon.some(({ visible }) => visible)).toBe(true)
    update({ ...rotated, width: 400 })
    expect(ribbon.every(({ visible }) => !visible)).toBe(true)
  })

  it('draws a small ribbon and its markings in one graphics object', () => {
    const { scene, graphics } = createRecordingScene()
    const geometry = lineGeometry(200)
    expect(renderRaceTrackGeometryBase(scene, geometry, false, 'cityscape')).toBeUndefined()
    expect(graphics).toHaveLength(1)
    expect(graphics[0]?.paints.some(([kind]) => kind === 'triangle')).toBe(true)
    expect(graphics[0]?.paints.some(([kind]) => kind === 'stroke')).toBe(true)
  })
})
