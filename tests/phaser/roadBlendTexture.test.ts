import { describe, expect, it, vi } from 'vitest'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { buildBridgePresentation } from '@/phaser/rendering/bridgeRenderer'
import { bridgePaintCommands } from '@/presentation/environments/bridgeMaterials'
import { roadBitmapTransform } from '@/presentation/environments/meadowBitmapTiles'
import { roadBlendColor } from '@/presentation/environments/roadBlendColor'
import { BLEND_PATCH_LENGTH, roadBlendMask, roadBlendPainter } from '@/presentation/environments/roadBlendTexture'
import { buildRoadRibbonQuads } from '@/presentation/environments/roadRibbonQuads'
import { ROAD_TEXTURE_SIZE, ROAD_TEXTURE_VARIANTS } from '@/presentation/environments/roadTextureVariants'

describe('road transition artwork', () => {
  it('keeps pure endpoints and deterministic, broken edges through the center', () => {
    const mask = roadBlendMask()
    const repeated = roadBlendMask()
    const row = (y: number) => Array.from({ length: ROAD_TEXTURE_SIZE }, (_, x) => mask[(y * ROAD_TEXTURE_SIZE + x) * 4 + 3])
    const height = mask.length / (ROAD_TEXTURE_SIZE * 4)
    expect(mask.every((value, index) => value === repeated[index])).toBe(true)
    expect(new Set(row(0))).toEqual(new Set([0]))
    expect(new Set(row(height - 1))).toEqual(new Set([255]))
    expect(new Set(row(height / 2)).size).toBeGreaterThan(64)
    const average = row(height / 2).reduce<number>((sum, alpha) => sum + (alpha ?? 0), 0) / ROAD_TEXTURE_SIZE
    expect(average).toBeGreaterThan(110)
    expect(average).toBeLessThan(145)
  })

  it('shares the patch across tiles and loop seams, without reusing another material, phase or radius', () => {
    const pattern = () => ({ setTransform: vi.fn() })
    const context = {
      createPattern: vi.fn(pattern), drawImage: vi.fn(), fillRect: vi.fn(), putImageData: vi.fn(),
      createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
    }
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
    try {
      const paint = roadBlendPainter(96)
      const source = { street: pattern(), dirt: pattern(), ice: pattern() }
      const join = { before: 'street', after: 'dirt', radius: 26, offset: 0 } as const
      const first = paint(source, join, 0)
      expect(paint(source, { ...join, offset: -6 }, 96 * ROAD_TEXTURE_VARIANTS - 6)).toBe(first)
      expect(paint(source, { ...join, offset: 6 }, 6)).toBe(first)
      expect(paint(source, { ...join, after: 'ice' }, 0)).not.toBe(first)
      expect(paint(source, { ...join, radius: 4 }, 0)).not.toBe(first)
      expect(paint(source, join, 21)).not.toBe(first)
      expect(paint(source, join, 0)).toBe(first)
      expect(context.createPattern).toHaveBeenCalledTimes(4)
      paint(source, join, 45)
      expect(paint(source, join, 0)).not.toBe(first)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps a single world-space patch on both sides of a join despite a fitted road repeat', () => {
    const { path, ribbon } = buildTrackGeometry({
      routeKind: 'point-to-point', terrain: EMPTY_TERRAIN,
      points: [{ x: 0, y: 0, surface: 'street' }, { x: 240, y: 0, surface: 'dirt' }, { x: 450, y: 0, surface: 'dirt' }],
    })
    const quads = buildRoadRibbonQuads(path, ribbon)
    const joined = quads.filter(quad => quad.blend)
    const origin = joined.find(quad => quad.blend?.offset === 0)?.from.x
    if (origin === undefined) throw new Error('Expected a road join')
    expect(new Set(joined.map(quad => quad.surface))).toEqual(new Set(['street', 'dirt']))
    for (const quad of joined) {
      const transform = roadBitmapTransform(quad, 87, ROAD_TEXTURE_SIZE, ROAD_TEXTURE_VARIANTS)
      expect(transform?.e).toBeCloseTo(origin - BLEND_PATCH_LENGTH / 2)
      expect(transform?.c).toBeCloseTo(BLEND_PATCH_LENGTH / ROAD_TEXTURE_SIZE)
    }
    const start = quads[0]
    if (!start) throw new Error('Expected a start quad')
    expect(roadBitmapTransform(start, 87, ROAD_TEXTURE_SIZE)?.c).toBeCloseTo(87 / ROAD_TEXTURE_SIZE)
  })

  it('uses the same transition through elevated quads and their vector base paint', () => {
    const geometry = buildTrackGeometry({
      routeKind: 'point-to-point', terrain: EMPTY_TERRAIN,
      points: [
        { x: -300, y: 0, surface: 'street' }, { x: 0, y: 0, surface: 'street', structure: 'overpass' },
        { x: 300, y: 0, surface: 'ice', structure: 'overpass' }, { x: 600, y: 0, surface: 'ice' },
        { x: 900, y: 0, surface: 'ice' },
      ],
    })
    const road = buildRoadRibbonQuads(geometry.path, geometry.ribbon)
    const surface = buildBridgePresentation(geometry).find(p => p.kind === 'surface' && p.roadQuad?.blend?.offset === 0)
    if (surface?.kind !== 'surface' || !surface.roadQuad?.blend) throw new Error('Expected an elevated ice join')
    const quad = surface.roadQuad
    expect(quad.blend).toEqual(road.find(item => item.from.distance === quad.from.distance)?.blend)
    const color = roadBlendColor(surface.roadQuad.blend, quad.to.distance - quad.from.distance, 'grass', 'nightRoad')
    expect(bridgePaintCommands(surface, 'grass', true)[0]).toMatchObject({ kind: 'fill', color })
  })
})
