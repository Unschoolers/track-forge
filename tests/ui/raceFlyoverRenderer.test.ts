import { requireFixture } from '../fixtures/requireFixture'
// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SceneryPropKind } from '@/domain/track/trackEnvironment'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import * as sceneryPresentation from '@/presentation/environments/sceneryPresentation'
import { getTrackEnvironment } from '@/presentation/environments'
import * as sceneryArt from '@/presentation/environments/sceneryBitmapArt'
import { roadBlendCss } from '@/presentation/environments/roadBlendColor'
import { roadSurfaceBlends } from '@/presentation/environments/roadSurfaceBlend'
import { roadColorsForEnvironment } from '@/presentation/environments/roadMaterials'
import { circuitEdgePaintColor } from '@/presentation/environments/circuitEdgePaint'
import { districtRoadColor } from '@/presentation/environments/districtRoad'
import { buildRoadDecorations } from '@/presentation/roadDecorations'
import { createRaceFlyoverRenderer } from '@/ui/components/raceFlyoverRenderer'
import { createRaceFlyover, type RaceFlyoverPlayback } from '@/ui/components/raceFlyover'
import * as vehicleBitmaps from '@/presentation/vehicleBitmapArt'
import * as vehiclePaint from '@/presentation/vehiclePaintArt'
import { VEHICLE_VISUAL_SCALE } from '@/presentation/vehicleArtwork'
import { PAINT_GRID, PAINT_TILE_SIZE } from '@/domain/track/texturePaint'
import * as paintArt from '@/presentation/environments/texturePaint'

function canvas(surface?: HTMLCanvasElement) {
  const colors: string[] = []
  const strokeColors: string[] = []
  const gradient = { addColorStop: vi.fn() }
  const methods = new Map<string, ReturnType<typeof vi.fn>>()
  const ctx = new Proxy({}, {
    get(_target, property) {
      if (property === 'canvas') return surface
      if (property === 'createLinearGradient' || property === 'createRadialGradient') return () => gradient
      if (property === 'createImageData') return (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4), colorSpace: 'srgb' })
      const key = String(property)
      if (!methods.has(key)) methods.set(key, vi.fn())
      return methods.get(key)
    },
    set(_target, property, value) {
      if (property === 'fillStyle' && typeof value === 'string') colors.push(value)
      if (property === 'strokeStyle' && typeof value === 'string') strokeColors.push(value)
      return true
    },
  }) as CanvasRenderingContext2D
  return { ctx, colors, strokeColors, methods }
}

describe('race flyover renderer', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(canvas().ctx)
  })

  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  it('cycles from default double speed to quadruple speed, pause and back', () => {
    let scheduled: FrameRequestCallback | undefined
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      scheduled = callback
      return 1
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { scheduled = undefined })
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    vi.stubGlobal('devicePixelRatio', 3)
    const track = createStarterTrack(asTrackId('playback'), 1)
    const geometry = new TrackGeometryService().get(track)
    const playback: RaceFlyoverPlayback = { elapsedSeconds: 0 }
    const view = createRaceFlyover(track, geometry, 'blue', { lighting: 'day', ghost: true, playback })
    try {
      const preview = requireFixture(view.element.querySelector('canvas'))
      Object.defineProperties(preview, {
        clientWidth: { value: 320 }, clientHeight: { value: 150 },
      })
      document.body.append(view.element)
      const frame = (at: number) => {
        const callback = scheduled
        if (!callback) throw new Error('Expected an animation frame')
        scheduled = undefined
        callback(at)
      }
      expect(scheduled).toBeUndefined()
      expect(view.element.querySelectorAll('.race-overview-marker.checkpoint')).toHaveLength(3)
      expect(view.element.querySelector('.race-overview-marker.start')).not.toBeNull()
      expect(view.element.querySelector('.race-overview-legend')?.textContent).toBe('StartCheckpoints')
      requireFixture(view.element.querySelector<HTMLButtonElement>('[data-action=toggle-race-preview-view]')).click()
      expect(view.element.querySelector('.race-overview-shell')?.hasAttribute('hidden')).toBe(true)
      const toggle = requireFixture(view.element.querySelector<HTMLButtonElement>('[data-action=toggle-race-flyover]'))
      expect(toggle.getAttribute('aria-label')).toBe('Double flyover speed')
      expect(toggle.textContent).toBe('2×')
      frame(0)
      expect(preview.width).toBe(640)
      expect(preview.height).toBe(300)
      frame(50)
      expect(playback.elapsedSeconds).toBeCloseTo(0.1)
      toggle.click()
      expect(playback.speed).toBe(4)
      expect(toggle.getAttribute('aria-label')).toBe('Pause flyover')
      frame(100)
      frame(150)
      expect(playback.elapsedSeconds).toBeCloseTo(0.3)
      toggle.click()
      expect(playback.speed).toBe(0)
      expect(toggle.getAttribute('aria-label')).toBe('Play flyover')
      frame(200)
      expect(playback.elapsedSeconds).toBeCloseTo(0.3)
      expect(scheduled).toBeUndefined()
      toggle.click()
      expect(playback.speed).toBe(2)
      expect(toggle.getAttribute('aria-label')).toBe('Double flyover speed')
      frame(250)
      frame(300)
      expect(playback.elapsedSeconds).toBeCloseTo(0.4)
    } finally {
      view.destroy()
      view.element.remove()
    }
  })

  it('reuses prepared terrain for the active lighting and rebuilds it after a lighting switch', () => {
    let scheduled: FrameRequestCallback | undefined
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { scheduled = callback; return 1 })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { scheduled = undefined })
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const base = createStarterTrack(asTrackId('cached-preview'), 1)
    const readCells = vi.fn(() => base.terrain.cells)
    const track = { ...base, terrain: { ...base.terrain, get cells() { return readCells() } } }
    const geometry = new TrackGeometryService().get(track)
    readCells.mockClear()
    const view = createRaceFlyover(track, geometry, 'blue', { lighting: 'day', ghost: false, playback: { elapsedSeconds: 0, speed: 0 } })
    try {
      const preview = requireFixture(view.element.querySelector('canvas'))
      Object.defineProperties(preview, { clientWidth: { value: 320 }, clientHeight: { value: 150 } })
      document.body.append(view.element)
      const frame = () => {
        const callback = scheduled
        if (!callback) throw new Error('Expected a preview frame')
        scheduled = undefined
        callback(0)
      }
      const viewToggle = requireFixture(view.element.querySelector<HTMLButtonElement>('[data-action=toggle-race-preview-view]'))
      expect(scheduled).toBeUndefined()
      viewToggle.click()
      frame()
      expect(readCells).toHaveBeenCalled()
      readCells.mockClear()
      view.setPresentation('red', 'day', true)
      frame()
      expect(readCells).not.toHaveBeenCalled()
      view.setPresentation('red', 'night', true)
      frame()
      expect(readCells).toHaveBeenCalled()
      readCells.mockClear()
      view.setPresentation('green', 'day', false)
      frame()
      expect(readCells).toHaveBeenCalled()
      expect(preview.dataset.car).toBe('green')
      readCells.mockClear()
      viewToggle.click()
      view.setPresentation('green', 'night', false)
      view.setPresentation('green', 'day', false)
      expect(scheduled).toBeUndefined()
      expect(readCells).not.toHaveBeenCalled()
      viewToggle.click()
      frame()
      expect(readCells).toHaveBeenCalled()
    } finally {
      view.destroy()
      view.element.remove()
    }
  })

  it.each([
    ['day', '#2d7344'],
    ['night', '#0e2b1d'],
  ] as const)('draws %s ground detail below the road', (lighting, baseColor) => {
    const track = { ...createStarterTrack(asTrackId('ground'), 1), trees: [] }
    const geometry = new TrackGeometryService().get(track)
    const frame = canvas()
    createRaceFlyoverRenderer(geometry, track, lighting)(frame.ctx, 320, 150, { elapsedSeconds: 0, car: 'blue', ghost: true })
    expect(frame.colors[0]).toBe(baseColor)
    expect(frame.methods.get('drawImage')).toHaveBeenCalled()
    expect(frame.methods.get('drawImage')?.mock.invocationCallOrder[0])
      .toBeLessThan(frame.methods.get('stroke')?.mock.invocationCallOrder[0] ?? 0)
  })

  it.each(['grass', 'cityscape'] as const)('bakes authored %s paint once, culls distant tiles and draws the nearby paint below the road', environment => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(function (this: HTMLCanvasElement) {
      return canvas(this).ctx
    })
    const paint = vi.spyOn(paintArt, 'paintTextureChunk').mockImplementation(() => {})
    const base = createStarterTrack(asTrackId('painted-flyover'), 1)
    const start = requireFixture(base.points[0])
    const near = { x: Math.floor(start.x / PAINT_TILE_SIZE), y: Math.floor(start.y / PAINT_TILE_SIZE), data: 'B'.repeat(PAINT_GRID ** 2) }
    const far = { ...near, x: near.x + 50 }
    const paintData = [near, far]
    const track = { ...base, environmentId: environment, ...(environment === 'grass' ? { texturePaint: paintData } : { cityscapeAppearance: { texturePaint: paintData } }) }
    const geometry = new TrackGeometryService().get(track)
    const draw = createRaceFlyoverRenderer(geometry, track, 'night')
    const nearImage = requireFixture(paint.mock.calls[0]?.[0].canvas)
    const farImage = requireFixture(paint.mock.calls[1]?.[0].canvas)
    const frame = canvas()
    const appearance = { elapsedSeconds: 0, car: 'blue', ghost: true } as const
    draw(frame.ctx, 320, 150, appearance)
    const drawImage = requireFixture(frame.methods.get('drawImage'))
    const paintIndex = drawImage.mock.calls.findIndex(([image]) => image === nearImage)
    expect(paintIndex).toBeGreaterThan(0)
    expect(drawImage.mock.calls[paintIndex]).toEqual([nearImage, near.x * 256, near.y * 256, 256, 256])
    expect(drawImage.mock.calls.some(([image]) => image === farImage)).toBe(false)
    expect(drawImage.mock.invocationCallOrder[paintIndex]).toBeLessThan(requireFixture(frame.methods.get('stroke')).mock.invocationCallOrder[0] ?? 0)
    draw(frame.ctx, 320, 150, { ...appearance, elapsedSeconds: 1 })
    expect(paint).toHaveBeenCalledTimes(2)
    expect(paint).toHaveBeenCalledWith(expect.anything(), near, nearImage.width, true, { paint: paintData, environment })
  })

  it.each(['grass', 'desert', 'cityscape', 'kids-room'] as const)('preserves the island in %s water using the actual shoreline', environmentId => {
    const base = createStarterTrack(asTrackId('island-flyover'), 1)
    const start = requireFixture(base.points[0])
    const cellSize = base.terrain.cellSize
    const cells = Array.from({ length: 9 }, (_, i) => ({
      column: Math.floor(start.x / cellSize) + i % 3,
      row: Math.floor(start.y / cellSize) + Math.floor(i / 3),
      kind: 'water' as const,
    })).filter((_, i) => i !== 4)
    const track = { ...base, environmentId, terrain: { cellSize, cells } }
    const geometry = new TrackGeometryService().get(track)
    const frame = canvas()
    createRaceFlyoverRenderer(geometry, track, 'day')(frame.ctx, 320, 150, { elapsedSeconds: 0, car: 'blue', ghost: true })
    expect(geometry.path.terrainSurface.contours).toHaveLength(2)
    expect(frame.methods.get('fill')).toHaveBeenCalledWith('evenodd')
    expect(frame.colors).toContain(getTrackEnvironment(environmentId).day.flyoverWater ?? '#287c9c')
  })

  it('draws the sampled blend quads through a material change that the long-route stride would skip', () => {
    const base = createStarterTrack(asTrackId('flyover-surface-blend'), 1)
    const track = {
      ...base,
      trees: [],
      environmentId: 'cityscape',
      routeKind: 'point-to-point',
      points: [
        { x: 0, y: 0, surface: 'street' },
        { x: 353, y: 0, surface: 'dirt' },
        { x: 700, y: 0, surface: 'ice' },
        { x: 15_000, y: 0, surface: 'ice' },
      ],
    } as const
    const geometry = new TrackGeometryService().get(track)
    const path = geometry.path
    const stride = Math.ceil(path.points.length / 1_200)
    expect(stride).toBeGreaterThan(1)
    const sample = requireFixture([...roadSurfaceBlends(path)].find(([index, blend]) =>
      index % stride !== 0 && blend.before === 'street' && blend.offset > 0 && blend.offset < 16))
    const [index, blend] = sample
    const a = requireFixture(geometry.ribbon[index])
    const b = requireFixture(geometry.ribbon[index + 1])
    const expectColor = (key: 'nightEdge' | 'nightRoad') =>
      roadBlendCss(blend, b.center.distance - a.center.distance, 'cityscape', key)
    const frame = canvas()

    createRaceFlyoverRenderer(geometry, track, 'night')(frame.ctx, 320, 150, { elapsedSeconds: 0, car: 'blue', ghost: true })

    expect(frame.colors).toContain(expectColor('nightRoad'))
    expect(frame.colors).toContain(expectColor('nightEdge'))
    expect(frame.methods.get('moveTo')).toHaveBeenCalledWith(a.left.x - 2, a.left.y)
    expect(frame.methods.get('lineTo')).toHaveBeenCalledWith(b.left.x + 2, b.left.y)
    expect(frame.strokeColors).not.toContain(roadColorsForEnvironment('street', 'cityscape').nightRoad)
    expect(frame.strokeColors).toContain(roadColorsForEnvironment('ice', 'cityscape').nightStripe)
  })

  it('bounds the road and marking work for a near-limit route with dense material changes', () => {
    const base = createStarterTrack(asTrackId('flyover-dense-surfaces'), 1)
    const surfaces = ['street', 'dirt', 'ice'] as const
    const track = {
      ...base,
      trees: [],
      environmentId: 'cityscape',
      routeKind: 'point-to-point',
      points: Array.from({ length: 1_997 }, (_, index) => ({
        x: index * 50, y: 0, surface: requireFixture(surfaces[index % surfaces.length]),
      })),
    } as const
    const geometry = new TrackGeometryService().get(track)
    expect(roadSurfaceBlends(geometry.path).size).toBeGreaterThan(16_000)

    const frame = canvas()
    const render = createRaceFlyoverRenderer(geometry, track, 'day')
    // Make every section visible so this checks the bound before culling.
    render(frame.ctx, 50_000, 150, { elapsedSeconds: 0, car: 'blue', ghost: true })

    expect(requireFixture(frame.methods.get('fill')).mock.calls.length).toBeLessThanOrEqual(2 * 1_200)
    expect(requireFixture(frame.methods.get('stroke')).mock.calls.length).toBeLessThanOrEqual(1_200)
    for (const surface of surfaces) {
      expect(frame.strokeColors).toContain(roadColorsForEnvironment(surface, 'cityscape').stripe)
    }
  })

  it('keeps the stroke rendering path for single-material roads', () => {
    const base = createStarterTrack(asTrackId('flyover-road-strokes'), 1)
    const track = {
      ...base,
      trees: [],
      routeKind: 'point-to-point',
      points: [0, 500].map(x => ({ x, y: 0, surface: 'street' as const })),
    } as const
    const geometry = new TrackGeometryService().get(track)
    const frame = canvas()

    createRaceFlyoverRenderer(geometry, track, 'day')(frame.ctx, 320, 150, { elapsedSeconds: 0, car: 'blue', ghost: true })

    const palette = roadColorsForEnvironment('street')
    expect(frame.strokeColors).toContain(palette.road)
    expect(frame.strokeColors).toContain(palette.edge)
    expect(frame.colors).not.toContain(palette.road)
  })

  it('prepares the Strip lights and palm planters once for the whole night flyover', () => {
    const sheet = vi.spyOn(sceneryArt, 'desertSheet').mockReturnValue(document.createElement('img'))
    const track = {
      ...createStarterTrack(asTrackId('flyover-promenade'), 1), environmentId: 'desert', trees: [], routeKind: 'point-to-point',
      points: [0, 2_000].map(x => ({ x, y: 16, surface: 'street' as const })),
      desertAppearance: { sceneryZones: Array.from({ length: 58 }, (_, x) => ({
        x, y: 2, kind: 'desert-strip' as const, density: 1, seed: 0,
      })) },
    } as const
    const geometry = new TrackGeometryService().get(track)
    const draw = createRaceFlyoverRenderer(geometry, track, 'night')
    expect(sheet).toHaveBeenCalledWith('habitat')
    const prepared = sheet.mock.calls.length
    expect(prepared).toBeLessThanOrEqual(8)
    const frame = canvas()
    for (const elapsedSeconds of [0, 1, 2]) draw(frame.ctx, 320, 150, { elapsedSeconds, car: 'blue', ghost: true })
    expect(sheet).toHaveBeenCalledTimes(prepared)
    expect(frame.colors).toContain('#302843')
  })

  it.each(['day', 'night'] as const)('colors paved Cityscape flyover sections by the painted district in %s', (lighting) => {
    const base = createStarterTrack(asTrackId('flyover-district-roads'), 1)
    const track = {
      ...base, environmentId: 'cityscape', trees: [], routeKind: 'point-to-point',
      points: [0, 1_000].map(x => ({ x, y: 16, surface: 'street' as const })),
      cityscapeAppearance: { sceneryZones: Array.from({ length: 10 }, (_, index) => ({
        x: index < 5 ? index + 2 : index + 16, y: 0,
        kind: index < 5 ? 'city-old-town' as const : 'city-industrial' as const, density: 100, seed: 0,
      })) },
    } as const
    const geometry = new TrackGeometryService().get(track)
    const frame = canvas()
    const night = lighting === 'night'
    const palette = roadColorsForEnvironment('street', 'cityscape')
    const surface = night ? palette.nightRoad : palette.road
    const tinted = (stone: number, docks: number) => `#${districtRoadColor(Number.parseInt(surface.slice(1), 16), { stone, commercial: 0, docks }, night).toString(16).padStart(6, '0')}`

    createRaceFlyoverRenderer(geometry, track, lighting)(frame.ctx, 320, 150, { elapsedSeconds: 0, car: 'blue', ghost: true })

    expect(frame.colors).toEqual(expect.arrayContaining([surface, tinted(1, 0), tinted(0, 1)]))
    expect(frame.strokeColors).toContain(night ? palette.nightStripe : palette.stripe)
  })

  it.each([
    ['grass', 'day'], ['grass', 'night'], ['desert', 'day'], ['desert', 'night'],
  ] as const)('shows shared edge paint instead of center dashes on %s asphalt (%s)', (environmentId, lighting) => {
    const base = createStarterTrack(asTrackId('flyover-road-paint'), 1)
    const track = {
      ...base, environmentId, trees: [],
      routeKind: 'point-to-point',
      points: [0, 500].map(x => ({ x, y: 0, surface: 'street' as const })),
    } as const
    const geometry = new TrackGeometryService().get(track)
    const frame = canvas()

    createRaceFlyoverRenderer(geometry, track, lighting)(frame.ctx, 320, 150, { elapsedSeconds: 0, car: 'blue', ghost: true })

    const palette = roadColorsForEnvironment('street', environmentId)
    expect(frame.colors).toContain(circuitEdgePaintColor(lighting === 'night'))
    expect(frame.strokeColors).not.toContain(lighting === 'night' ? palette.nightStripe : palette.stripe)
  })

  it('keeps unpaved markings while using shared edge paint on a legacy grass circuit', () => {
    const track = createStarterTrack(asTrackId('flyover-road-paint-legacy'), 1)
    const geometry = new TrackGeometryService().get(track)
    const frame = canvas()

    createRaceFlyoverRenderer(geometry, track, 'day')(frame.ctx, 1_600, 600, { elapsedSeconds: 0, car: 'blue', ghost: true })

    expect(frame.colors).toContain(circuitEdgePaintColor(false))
    expect(frame.strokeColors).not.toContain(roadColorsForEnvironment('street').stripe)
    expect(frame.strokeColors).toContain(roadColorsForEnvironment('dirt').stripe)
    expect(frame.strokeColors).toContain(roadColorsForEnvironment('ice').stripe)
  })

  it('uses current track decoration paint and keeps the dash on sections with cones', () => {
    const base = createStarterTrack(asTrackId('flyover-decoration'), 1)
    const track = {
      ...base,
      environmentId: 'cityscape',
      routeKind: 'point-to-point',
      points: [0, 300].map(x => ({ x, y: 0, surface: 'street' as const })),
    } as const
    const geometry = new TrackGeometryService().get(track)
    const options = { elapsedSeconds: 0, car: 'blue', ghost: true } as const
    const stripe = roadColorsForEnvironment('street', 'cityscape').stripe
    const crosswalk = { ...track, points: track.points.map(point => ({ ...point, decoration: 'crosswalk' as const })) }
    const crossingFrame = canvas()
    createRaceFlyoverRenderer(geometry, crosswalk, 'day')(crossingFrame.ctx, 320, 150, options)
    const polygon = buildRoadDecorations(geometry, crosswalk.points, false)[0]?.polygons[0]
    if (!polygon) throw new Error('Expected crosswalk paint')
    expect(crossingFrame.colors).toContain(
      `rgba(${polygon.color >> 16},${(polygon.color >> 8) & 255},${polygon.color & 255},${polygon.alpha})`,
    )
    expect(crossingFrame.strokeColors).not.toContain(stripe)

    const cones = { ...track, points: track.points.map(point => ({ ...point, decoration: 'cones' as const })) }
    const coneFrame = canvas()
    createRaceFlyoverRenderer(geometry, cones, 'day')(coneFrame.ctx, 320, 150, options)
    expect(coneFrame.strokeColors).toContain(stripe)
  })

  it('keeps adjacent level-one and level-two hill runs visually distinct', () => {
    const base = createStarterTrack(asTrackId('two-level-flyover'), 1)
    const baseGeometry = new TrackGeometryService().get(base)
    const start = baseGeometry.path.points[0]
    if (!start) throw new Error('Starter track has no road points')
    const column = Math.floor(start.x / 32)
    const row = Math.floor(start.y / 32)
    const track = {
      ...base,
      terrain: {
        cellSize: 32,
        cells: [
          { column, row, kind: 'hill' },
          { column: column + 1, row, kind: 'hill', level: 2 },
        ],
      } as typeof base.terrain,
    }
    const geometry = new TrackGeometryService().get(track)
    const frame = canvas()

    createRaceFlyoverRenderer(geometry, track, 'day')(frame.ctx, 320, 150, { elapsedSeconds: 0, car: 'blue', ghost: true })

    expect(frame.colors).toContain(getTrackEnvironment('grass').day.flyoverHill)
    expect(frame.colors).toContain('rgba(20,18,14,.24)')
  })

  it.each(['cityscape', 'desert'] as const)('uses the %s night palette and draws authored scenery', (environmentId) => {
    const plan = vi.spyOn(sceneryPresentation, 'buildSceneryRenderPlan')
    const base = createStarterTrack(asTrackId('themed'), 1)
    const [start] = base.points
    if (!start) throw new Error('Starter track has no road points')
    const kind: SceneryPropKind = environmentId === 'cityscape' ? 'city-building' : 'desert-cactus'
    const track = { ...base, environmentId, scenery: [{ ...start, kind }] }
    const geometry = new TrackGeometryService().get(track)
    const frame = canvas()
    createRaceFlyoverRenderer(geometry, track, 'night')(frame.ctx, 320, 150, { elapsedSeconds: 0, car: 'blue', ghost: true })
    expect(plan.mock.lastCall?.[1]).toEqual(track.scenery)
    expect(frame.colors[0]).toBe(getTrackEnvironment(environmentId).night.flyoverGround)
    expect(frame.methods.get('fill')).toHaveBeenCalled()
  })

  it.each([['cityscape', 'city-bus-stop'], ['kids-room', 'kids-dinosaur']] as const)(
    'draws the selected %s prop once at its authored world angle', (environmentId, kind) => {
      const base = createStarterTrack(asTrackId('flyover-directed-city'), 1)
      const prop = { kind, x: 110, y: -100, variant: 4, facing: 'west' } as const
      const track = {
        ...base, origin: 'local', environmentId, routeKind: 'point-to-point', trees: [],
        points: [0, 3600].map(x => ({ x, y: 0, surface: 'street' as const })), scenery: [prop],
      } as const
      const source = document.createElement('canvas')
      const atlas = vi.spyOn(sceneryArt, 'getSceneryAtlas').mockImplementation(frame => ({
        ...sceneryArt.sceneryAtlasCell(frame).atlas, source,
      }))
      const render = createRaceFlyoverRenderer(new TrackGeometryService().get(track), track, 'day')
      const frame = canvas()
      render(frame.ctx, 1200, 350, { elapsedSeconds: 0, car: 'blue', ghost: true })
      expect(atlas).toHaveBeenCalledExactlyOnceWith(`${kind}-4`, false)
      expect(frame.methods.get('rotate')).toHaveBeenCalledWith(Math.PI / 2)
      expect(track.scenery).toEqual([prop])
    },
  )

  it('draws the daytime roof’s projected footprint before its overhead sprite', () => {
    const base = createStarterTrack(asTrackId('flyover-roof-shadow'), 1)
    const track = {
      ...base, origin: 'local', environmentId: 'cityscape', routeKind: 'point-to-point', trees: [],
      points: [0, 1000].map(x => ({ x, y: 0, surface: 'street' as const })),
      scenery: [{ kind: 'city-house', x: 110, y: -100, facing: 'east', variant: 1 }],
    } as const
    const source = document.createElement('canvas')
    vi.spyOn(sceneryArt, 'getSceneryAtlas').mockImplementation(frame => ({
      ...sceneryArt.sceneryAtlasCell(frame).atlas, source,
    }))
    const frame = canvas()
    const render = createRaceFlyoverRenderer(new TrackGeometryService().get(track), track, 'day')
    render(frame.ctx, 1200, 350, { elapsedSeconds: 0, car: 'blue', ghost: true })

    const ellipses = requireFixture(frame.methods.get('ellipse')).mock
    const draws = requireFixture(frame.methods.get('drawImage')).mock
    const shade = ellipses.calls.findIndex(([x, y, , , heading]) => x > 110 && y > -100 && heading === 3 * Math.PI / 2)
    const roof = draws.calls.findIndex(([image]) => image === source)
    expect(shade).toBeGreaterThanOrEqual(0)
    expect(roof).toBeGreaterThanOrEqual(0)
    expect(ellipses.invocationCallOrder[shade]).toBeLessThan(requireFixture(draws.invocationCallOrder[roof]))
  })

  it('keeps mirrored elevations vertical as the flyover camera yaws and lets flat props turn with the ground', () => {
    const base = createStarterTrack(asTrackId('upright-flyover'), 1)
    const track = {
      ...base,
      routeKind: 'point-to-point', environmentId: 'desert', trees: [],
      points: [0, 600].map(x => ({ x, y: 0, surface: 'street' as const })),
      scenery: [{ kind: 'desert-cactus', x: 100, y: 90, rotation: 180 }, { kind: 'desert-boulder', x: 160, y: 90, rotation: 60 }],
    } as const
    const cactus = document.createElement('canvas')
    const boulder = document.createElement('canvas')
    const bitmap = vi.spyOn(sceneryArt, 'getSceneryAtlas').mockImplementation(kind => ({
      ...sceneryArt.sceneryAtlasCell(kind).atlas, source: kind.startsWith('desert-cactus') ? cactus : boulder,
    }))
    const geometry = new TrackGeometryService().get(track)
    const render = createRaceFlyoverRenderer(geometry, track, 'night')
    const headings = []
    for (const elapsedSeconds of [0, .1]) {
      const frame = canvas()
      render(frame.ctx, 320, 150, { elapsedSeconds, car: 'blue', ghost: true })
      const rotate = requireFixture(frame.methods.get('rotate')).mock
      const heading = requireFixture(rotate.calls[0])[0]
      headings.push(heading)
      expect(requireFixture(rotate.calls[1])[0] + heading).toBeCloseTo(0)
      expect(rotate.calls[2]).toEqual([Math.PI / 3])
      const draw = requireFixture(frame.methods.get('drawImage')).mock
      const mirror = requireFixture(frame.methods.get('scale')).mock
      const mirrorIndex = mirror.calls.findIndex(([x, y]) => x === -1 && y === 1)
      const cactusIndex = draw.calls.findIndex(([image]) => image === cactus)
      const boulderIndex = draw.calls.findIndex(([image]) => image === boulder)
      expect(draw.calls[cactusIndex]?.slice(1, 5)).toEqual([expect.any(Number), 0, 256, 256])
      expect(draw.calls[boulderIndex]?.slice(1, 5)).toEqual([expect.any(Number), 0, 256, 256])
      expect(mirror.calls.filter(([x, y]) => x === -1 && y === 1)).toHaveLength(1)
      expect(mirror.invocationCallOrder[mirrorIndex]).toBeLessThan(requireFixture(draw.invocationCallOrder[cactusIndex]))
      expect(draw.invocationCallOrder[cactusIndex]).toBeLessThan(requireFixture(draw.invocationCallOrder[boulderIndex]))
    }
    expect(headings[0]).not.toBe(headings[1])
    expect(bitmap).toHaveBeenCalledTimes(2)
  })

  it('keeps the camera continuous across the closed route seam', () => {
    const track = createStarterTrack(asTrackId('seam'), 1)
    const geometry = new TrackGeometryService().get(track)
    const render = createRaceFlyoverRenderer(geometry, track, 'day')
    const frame = canvas()
    const last = geometry.path.points.at(-1)
    const first = geometry.path.points[0]
    if (!last || !first) throw new Error('Expected a complete route')
    const seamMiddle = (last.distance + geometry.path.totalLength) / 2
    render(frame.ctx, 320, 150, { elapsedSeconds: (seamMiddle - geometry.start.distance - 45) / 70, car: 'blue', ghost: true })
    const camera = frame.methods.get('translate')?.mock.calls[1]
    expect(camera?.[0]).toBeCloseTo(-(last.x + first.x) / 2, 4)
    expect(camera?.[1]).toBeCloseTo(-(last.y + first.y) / 2, 4)
  })

  it('caches the selected paint and neon while leaving rival artwork unchanged', () => {
    const track = createStarterTrack(asTrackId('paint-flyover'), 1)
    const geometry = new TrackGeometryService().get(track)
    const source = document.createElement('img')
    const painted = document.createElement('canvas')
    vi.spyOn(vehicleBitmaps, 'getVehicleBodyBitmap').mockImplementation(car => car === 'blue' ? source : undefined)
    const paint = vi.spyOn(vehiclePaint, 'createPaintedVehicleBitmap').mockReturnValue(painted)
    const render = createRaceFlyoverRenderer(geometry, track, 'night')
    const frame = canvas()
    const options = { elapsedSeconds: 0, car: 'blue', ghost: false, paint: 'violet', neonColor: 'gold' } as const

    render(frame.ctx, 320, 150, options)
    render(frame.ctx, 320, 150, { ...options, elapsedSeconds: 1 })
    expect(paint).toHaveBeenCalledTimes(1)
    expect(paint).toHaveBeenCalledWith(source, { car: 'blue', paint: 'violet', skin: undefined, finish: 'matte' }, { night: true })
    expect(frame.methods.get('drawImage')?.mock.calls.filter(([image]) => image === painted)).toHaveLength(2)
    expect(frame.colors).toContain('#ff4f4f')

    render(frame.ctx, 320, 150, { ...options, paint: 'cyan' })
    expect(paint).toHaveBeenCalledTimes(2)
    render(frame.ctx, 320, 150, { ...options, paint: 'cyan', finish: 'metallic' })
    expect(paint).toHaveBeenCalledTimes(3)
    render(frame.ctx, 320, 150, { ...options, paint: 'factory', finish: 'metallic' })
    expect(paint).toHaveBeenLastCalledWith(source, { car: 'blue', paint: 'factory', skin: undefined, finish: 'metallic' }, { night: true })
  })

  it('draws the selected car and rivals in normal mode but only the selected car in ghost mode', () => {
    const track = createStarterTrack(asTrackId('flyover'), 1)
    const geometry = new TrackGeometryService().get(track)
    const normal = canvas()
    createRaceFlyoverRenderer(geometry, track, 'day')(normal.ctx, 320, 150, { elapsedSeconds: 0, car: 'blue', ghost: false })
    expect(normal.colors).toContain('#3a8cff')
    expect(normal.colors).toContain('#ff4f4f')
    expect(normal.colors).toContain('#49d66f')
    expect(normal.colors).not.toContain('rgba(0, 0, 0, .24)')
    expect(normal.colors).not.toContain('rgba(21, 54, 31, .24)')
    expect(normal.methods.get('scale')?.mock.calls.filter(
      ([x, y]) => x === VEHICLE_VISUAL_SCALE && y === VEHICLE_VISUAL_SCALE,
    )).toHaveLength(3)
    const ghost = canvas()
    createRaceFlyoverRenderer(geometry, track, 'night')(ghost.ctx, 320, 150, { elapsedSeconds: 1, car: 'blue', ghost: true })
    expect(ghost.colors).toContain('#3a8cff')
    expect(ghost.colors).not.toContain('#ff4f4f')
    expect(ghost.colors).toContain('#0e2b1d')
    expect(ghost.methods.get('scale')?.mock.calls.filter(
      ([x, y]) => x === VEHICLE_VISUAL_SCALE && y === VEHICLE_VISUAL_SCALE,
    )).toHaveLength(1)
  })
})
