// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import { crc32 } from '@/domain/contentStudio/raster'
import { ROAD_GEOMETRY } from '@/domain/config'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { buildRoadRibbonQuads } from '@/presentation/environments/roadRibbonQuads'
import { indexBitmapItems, roadBitmapTransform } from '@/presentation/environments/meadowBitmapTiles'
import { buildRoadTextureStrip, ROAD_TEXTURE_VARIANTS, roadTextureRepeat, ROAD_TEXTURE_SIZE, ROAD_TEXTURE_SURFACES, validateRoadAtlasDimensions } from '@/presentation/environments/roadTextureVariants'
import * as bitmapArt from '@/presentation/environments/meadowBitmapArt'
import { createEditorRoadBitmapLayers, createKidsRoomFlyoverRoadTiles, createRaceBitmapLayers } from '@/presentation/environments/meadowBitmapTiles'
import { circuitEdgePaintColor } from '@/presentation/environments/circuitEdgePaint'
import { MEADOW_VERGES } from '@/presentation/environments/meadow/verge'
import { requireFixture } from '../fixtures/requireFixture'

function recordingRoadCanvas() {
  const commands: unknown[][] = []
  const pattern = { setTransform: (transform: DOMMatrix2DInit) => commands.push(['pattern', transform]) }
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalCompositeOperation: 'source-over',
    globalAlpha: 1,
    scale: vi.fn(), translate: vi.fn(), save: vi.fn(), restore: vi.fn(),
    createPattern: () => pattern,
    ellipse: vi.fn(),
    createLinearGradient: () => ({ addColorStop: vi.fn() }),
    clip: vi.fn((_path?: Path2D, rule?: CanvasFillRule) => commands.push(['clip', rule])),
    drawImage: vi.fn(), clearRect: vi.fn(),
    fillRect() { commands.push(['fillRect', this.globalCompositeOperation, this.globalAlpha]) },
    beginPath: () => commands.push(['begin']),
    moveTo: (x: number, y: number) => commands.push(['move', x, y]),
    lineTo: (x: number, y: number) => commands.push(['line', x, y]),
    closePath: () => commands.push(['close']),
    fill() { commands.push(['fill', typeof this.fillStyle === 'string' ? this.fillStyle : 'pattern']) },
    stroke() { commands.push(['stroke', this.strokeStyle, this.lineWidth]) },
  }
  const canvas = document.createElement('canvas')
  Object.defineProperty(canvas, 'getContext', { value: () => ctx })
  return { canvas, context: requireFixture(canvas.getContext('2d')), commands, ctx }
}

function mockRoadSwatches() {
  const swatch = document.createElement('canvas')
  swatch.width = 256
  swatch.height = 768
  const art = vi.spyOn(bitmapArt, 'getEnvironmentBitmapArt')
  vi.mocked(bitmapArt.getEnvironmentBitmapArt, { partial: true }).mockReturnValue({
    road: { street: swatch, dirt: swatch, ice: swatch },
  })
  return art
}

describe('shared editor and race road painting', () => {
  it.each(['grass', 'desert', 'cityscape', 'kids-room', 'park sidewalk'] as const)(
    'bakes the same base, swatch and marking commands for a %s stage in editor and race',
    (scene) => {
      // At night only the sidewalk reaches the next tile. The painted
      // park sits at the first row of lots, well behind the curb.
      const night = scene === 'park sidewalk'
      const environment = scene === 'park sidewalk' ? 'cityscape' : scene
      const zones = night ? [{ x: 4, y: 10, kind: 'city-park' as const, density: 1, seed: 8 }] : undefined
      const y = night ? 202 : 128
      const geometry = buildTrackGeometry({
        routeKind: 'point-to-point',
        points: [{ x: 80, y, surface: 'street' }, { x: 180, y, surface: 'street' }],
        terrain: EMPTY_TERRAIN,
      })
      const art = mockRoadSwatches()
      const editorCanvas = recordingRoadCanvas()
      const raceCanvas = recordingRoadCanvas()
      const flyoverCanvas = recordingRoadCanvas()
      const create = vi.spyOn(bitmapArt, 'createArtCanvas').mockImplementation(recordingRoadCanvas)
      try {
        const editor = requireFixture(createEditorRoadBitmapLayers(geometry, night, environment, 'local-ground', zones))
        const race = requireFixture(createRaceBitmapLayers(geometry, night, environment, 'none', zones))
        const flyover = environment === 'kids-room' ? requireFixture(createKidsRoomFlyoverRoadTiles(geometry, night)) : undefined
        create.mockReturnValueOnce(editorCanvas).mockReturnValueOnce(raceCanvas).mockReturnValueOnce(flyoverCanvas)
        const tile = requireFixture(editor.road.all().find(item => item.x === 0 && item.y === Number(night)))
        editor.road.bake(tile, 256)
        race.road.bake(tile, 256)
        expect(editorCanvas.commands).toEqual(raceCanvas.commands)
        if (zones) expect(editorCanvas.commands.some(([cmd, , py]) => cmd === 'line' && Number(py) > 256)).toBe(true)
        expect(editorCanvas.commands.some(([kind]) => kind === 'pattern')).toBe(true)
        expect(editorCanvas.commands.some(([kind, fill]) => kind === 'fill' && fill === circuitEdgePaintColor(false)))
          .toBe(environment === 'grass' || environment === 'desert')
        if (flyover) {
          flyover.bake(tile, 256)
          expect(flyoverCanvas.commands).toEqual(raceCanvas.commands)
          expect(editorCanvas.ctx.clearRect).toHaveBeenCalled()
          expect(editorCanvas.commands.some(([kind, composite]) => kind === 'fillRect' && composite === 'lighter')).toBe(true)
        }
      } finally {
        create.mockRestore()
        art.mockRestore()
      }
    },
  )

  it('clips the painted town path against a pond before drawing it in editor and race', () => {
    const geometry = buildTrackGeometry({
      routeKind: 'point-to-point',
      points: [{ x: 80, y: 202, surface: 'street' }, { x: 180, y: 202, surface: 'street' }],
      terrain: { cellSize: 32, cells: [{ column: 4, row: 8, kind: 'water' }] },
    })
    const zones = [{ x: 4, y: 10, kind: 'small-town', density: 100, seed: 0 }] as const
    const art = mockRoadSwatches()
    const create = vi.spyOn(bitmapArt, 'createArtCanvas')
    class LandMask {
      rect = vi.fn()
      moveTo = vi.fn()
      lineTo = vi.fn()
      closePath = vi.fn()
    }
    vi.stubGlobal('Path2D', LandMask)
    try {
      const editor = requireFixture(createEditorRoadBitmapLayers(geometry, false, 'grass', 'local-ground', zones))
      const race = requireFixture(createRaceBitmapLayers(geometry, false, 'grass', 'none', zones))
      const tile = requireFixture(editor.road.all().find(item => item.x === 0 && item.y === 1))
      for (const layers of [editor, race]) {
        const canvas = recordingRoadCanvas()
        create.mockReturnValueOnce(canvas)
        layers.road.bake(tile, 256)
        expect(canvas.ctx.clip).toHaveBeenCalledWith(expect.any(LandMask), 'evenodd')
        const clipped = canvas.commands.findIndex(([command, rule]) => command === 'clip' && rule === 'evenodd')
        const verge = canvas.commands.findIndex(([command, fill]) => command === 'fill' && fill === MEADOW_VERGES['small-town'][0])
        expect(clipped).toBeGreaterThanOrEqual(0)
        expect(verge).toBeGreaterThan(clipped)
      }
    } finally {
      vi.unstubAllGlobals()
      create.mockRestore()
      art.mockRestore()
    }
  })
})

describe('Meadow bitmap geometry', () => {
  it('invalidates unchanged road tiles when a closed edit changes canonical texture repeat', () => {
    const art = vi.spyOn(bitmapArt, 'getEnvironmentBitmapArt').mockReturnValue({} as bitmapArt.EnvironmentBitmapArt)
    const makeGeometry = (farX: number) => buildTrackGeometry({
      routeKind: 'circuit',
      points: [
        { x: 0, y: 0, surface: 'street' },
        { x: 240, y: 0, surface: 'street' },
        { x: farX, y: 240, surface: 'street' },
        { x: 0, y: 240, surface: 'street' },
      ],
      terrain: EMPTY_TERRAIN,
    })
    try {
      const before = createEditorRoadBitmapLayers(makeGeometry(240), false, 'grass', 'local-ground')
      const after = createEditorRoadBitmapLayers(makeGeometry(360), false, 'grass', 'local-ground')
      if (!before || !after) throw new Error('Expected editor road bitmap layers')
      const stableTile = before.road.all().find(tile => tile.x === 0 && tile.y === 0)
      if (!stableTile) throw new Error('Expected road coverage in the initial tile')
      const key = `${stableTile.x}:${stableTile.y}`
      expect(after.road.all().some(tile => `${tile.x}:${tile.y}` === key)).toBe(true)
      expect(after.road.tileContentKey?.(key)).not.toBe(before.road.tileContentKey?.(key))
    } finally {
      art.mockRestore()
    }
  })

  it('indexes an overlapping item in all relevant world tiles in paint order', () => {
    const items = [
      [{ x: -4, y: -6 }, { x: 6, y: 8 }],
      [{ x: 3, y: 3 }, { x: 9, y: 9 }],
    ]
    const index = indexBitmapItems(items, item => item)
    expect([...index.keys()].sort()).toEqual(['-1:-1', '-1:0', '0:-1', '0:0'])
    expect(index.get('0:0')).toEqual(items)
  })

  it('uses the same longitudinal texture phase at adjoining straight road samples', () => {
    const geometry = buildTrackGeometry({
      routeKind: 'point-to-point',
      points: [{ x: 0, y: 0, surface: 'street' }, { x: 240, y: 0, surface: 'street' }],
      terrain: EMPTY_TERRAIN,
    })
    const quads = buildRoadRibbonQuads(geometry.path, geometry.ribbon)
    const first = quads[0], next = quads[1]
    if (!first || !next) throw new Error('Expected two road quads')
    const a = roadBitmapTransform(first, 96, 96)
    const b = roadBitmapTransform(next, 96, 96)
    expect(a?.c).toBeCloseTo(1)
    expect(a?.b).toBeCloseTo(ROAD_GEOMETRY.surfaceWidth / 96)
    expect(a?.e).toBeCloseTo(b?.e ?? NaN)
    expect(a?.f).toBeCloseTo(b?.f ?? NaN)
  })
})

describe('road bitmap variations', () => {
  // Checksums from the original three-pass painter, including alpha and
  // asymmetric pixels. The odd-size case catches incorrect wrap rounding.
  it.each([[8, 1882844583], [17, 3567921388], [256, 2085295121]])('writes the existing %ipx strip directly into ImageData', (size, checksum) => {
    const input = Uint8ClampedArray.from({ length: size * size * 4 }, (_, i) => ((i * 37) ^ (i >> 5) ^ (i >> 11)) & 255)
    const output = new Uint8ClampedArray(input.length * ROAD_TEXTURE_VARIANTS)
    const result = buildRoadTextureStrip(input, size, output)
    expect(result === output).toBe(true)
    expect(crc32(new Uint8Array(output.buffer), 0, output.length)).toBe(checksum)
    expect(() => buildRoadTextureStrip(input, size, output.subarray(1))).toThrow(/destination/)
  })

  it('bakes three distinct deterministic swatches with blended boundaries, including wraparound', () => {
    const size = 24
    const input = new Uint8ClampedArray(size * size * 4)
    // Horizontally asymmetric but longitudinally constant source isolates the
    // variation boundary from ordinary source texture detail.
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        input.set([x * 9, x * 5, 60, 255], (y * size + x) * 4)
      }
    }
    const strip = buildRoadTextureStrip(input, size)
    expect(strip).toHaveLength(input.length * ROAD_TEXTURE_VARIANTS)
    expect(strip).toEqual(buildRoadTextureStrip(input, size))
    const row = (y: number) => strip.slice(y * size * 4, (y + 1) * size * 4)
    expect(row(size / 2)).not.toEqual(row(size + size / 2))
    expect(row(size + size / 2)).not.toEqual(row(size * 2 + size / 2))
    expect(row(size / 2)).not.toEqual(row(size * 2 + size / 2))
    for (let i = 1; i <= ROAD_TEXTURE_VARIANTS; i++) {
      expect(row(i * size - 1)).toEqual(row((i * size) % (size * ROAD_TEXTURE_VARIANTS)))
    }
    expect(() => buildRoadTextureStrip(input, size + 1)).toThrow('Invalid road material swatch')
  })

  it('advances texture phase across all three cells instead of restarting every 96 units', () => {
    const geometry = buildTrackGeometry({
      routeKind: 'point-to-point',
      points: [{ x: 0, y: 0, surface: 'street' }, { x: 400, y: 0, surface: 'street' }],
      terrain: EMPTY_TERRAIN,
    })
    const first = buildRoadRibbonQuads(geometry.path, geometry.ribbon)[0]
    if (!first) throw new Error('Expected a road quad')
    const at = (distance: number) => roadBitmapTransform({
      ...first, from: { ...first.from, distance },
    }, 96, 96, ROAD_TEXTURE_VARIANTS)
    const origin = requireFixture(at(0))
    const phase = requireFixture(origin.e)
    expect(requireFixture(at(96)).e).toBeCloseTo(phase - 96)
    expect(requireFixture(at(192)).e).toBeCloseTo(phase - 192)
    expect(requireFixture(at(288)).e).toBeCloseTo(phase)
    expect(requireFixture(at(192)).c).toBeCloseTo(requireFixture(origin.c))
    expect(roadTextureRepeat(720, false)).toBe(96)
    const closed = roadTextureRepeat(720, true) * ROAD_TEXTURE_VARIANTS
    expect(720 / closed).toBeCloseTo(Math.round(720 / closed))
  })
})

describe('high-resolution road atlases', () => {
  it('uses three independent 256px cells in the stable street/mud/ice order', () => {
    expect(ROAD_TEXTURE_SIZE).toBe(256)
    expect(ROAD_TEXTURE_SURFACES).toEqual(['street', 'dirt', 'ice'])
    expect(() => validateRoadAtlasDimensions(768, 256)).not.toThrow()
    expect(() => validateRoadAtlasDimensions(144, 96)).toThrow('Unexpected road artwork atlas dimensions')
    expect(() => validateRoadAtlasDimensions(256, 768)).toThrow()
  })
})
