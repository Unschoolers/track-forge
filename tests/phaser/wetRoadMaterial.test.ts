import { describe, expect, it, vi } from 'vitest'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { WetRoadMaterial, wetRoadMaskPaint } from '@/phaser/rendering/wetRoadMaterial'
import { groundedRoadQuads, wetRoadQuads } from '@/presentation/wetRoadMask'
import { requireFixture } from '../fixtures/requireFixture'

vi.mock('phaser', () => ({ default: { WEBGL: 2 } }))

const geometry = buildTrackGeometry({
  routeKind: 'point-to-point', terrain: EMPTY_TERRAIN,
  points: [
    { x: 0, y: 0, surface: 'street' }, { x: 120, y: 0, surface: 'dirt' },
    { x: 240, y: 0, surface: 'ice' }, { x: 360, y: 0, surface: 'street' },
    { x: 480, y: 0, surface: 'street' },
  ],
})

describe('wet road mask joins', () => {
  it('uses the existing static wet finish if WebGL could not load the road normal', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const image = { setDisplaySize: vi.fn().mockReturnThis(), setDepth: vi.fn().mockReturnThis(), setAlpha: vi.fn().mockReturnThis(), destroy: vi.fn() }
    const context = {
      setTransform: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), fill: vi.fn(),
      save: vi.fn(), restore: vi.fn(), createLinearGradient: () => ({ addColorStop: vi.fn() }),
    }
    const scene = {
      game: { renderer: { type: 2 } }, add: { image: () => image },
      textures: { exists: () => false, createCanvas: () => ({ context, refresh: vi.fn() }), remove: vi.fn() },
    }
    try {
      const material = new WetRoadMaterial(scene as never, geometry, 'cityscape', { quality: 'medium', night: true, wetness: 1 })
      expect(image.setAlpha).toHaveBeenCalledWith(.3)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('cityscape'))
      material.destroy()
      expect(image.destroy).toHaveBeenCalledOnce()
      expect(scene.textures.remove).toHaveBeenCalledOnce()
    } finally {
      warn.mockRestore()
    }
  })

  it('keeps the native asphalt and dirt IDs and fades both to zero coverage at their shared edge', () => {
    const quads = groundedRoadQuads(geometry)
    const dirt = requireFixture(quads.find(quad => quad.blend?.before === 'street' && quad.blend.offset === 0))
    const street = requireFixture(quads.find(quad => quad.to.distance === dirt.from.distance))
    const streetPaint = requireFixture(wetRoadMaskPaint(street, false))
    const dirtPaint = requireFixture(wetRoadMaskPaint(dirt, false))
    expect(streetPaint.color).toBe('rgb(255,128,255)')
    expect(dirtPaint.color).toBe('rgb(255,128,66)')
    const [streetStart, streetMiddle, streetEnd] = requireFixture(streetPaint.erase)
    const [dirtStart, dirtMiddle, dirtEnd] = requireFixture(dirtPaint.erase)
    expect(streetEnd).toBe(1)
    expect(dirtStart).toBe(1)
    expect(streetStart).toBeLessThan(streetMiddle)
    expect(dirtMiddle).toBeGreaterThan(dirtEnd)
  })

  it('gives nighttime asphalt the same fade without admitting the adjoining ice into the night mask', () => {
    const nightQuads = wetRoadQuads(geometry)
    const street = requireFixture(nightQuads.find(quad => quad.blend?.before === 'ice' && quad.blend.offset === 0))
    expect(nightQuads.every(quad => quad.surface === 'street')).toBe(true)
    const paint = requireFixture(wetRoadMaskPaint(street, false))
    expect(paint.color).toBe('rgb(255,128,255)')
    expect(paint.erase?.[0]).toBe(1)
    expect(wetRoadMaskPaint(street, true)).toEqual({ color: '#293f50', erase: paint.erase })
  })

  it('mixes dirt and ice without tapering coverage or entering the asphalt shader branch', () => {
    const quads = groundedRoadQuads(geometry)
    const ice = requireFixture(quads.find(quad => quad.blend?.before === 'dirt' && quad.blend.offset === 0))
    expect(wetRoadMaskPaint(ice, false)).toEqual({ color: 'rgb(255,128,115)' })
    expect(wetRoadMaskPaint(ice, true)).toEqual({ color: 'rgb(97,106,110)' })
    const unchanged = requireFixture(quads.find(quad => quad.surface === 'ice' && !quad.blend))
    expect(wetRoadMaskPaint(unchanged, false)).toEqual({ color: 'rgb(255,128,150)' })
    expect(wetRoadMaskPaint(unchanged, true)).toEqual({ color: '#7290a1' })
  })
})
