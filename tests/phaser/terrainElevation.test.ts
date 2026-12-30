import { describe, expect, it } from 'vitest'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { manualSceneryCover } from '@/phaser/rendering/sceneryCover'
import { TerrainPatch } from '@/phaser/rendering/terrainSurfaceMesh'
import { TerrainElevation, terrainElevation } from '@/phaser/rendering/terrainElevation'

function roadPath(level: 1 | 2) {
  const cells = Array.from({ length: 14 * 14 }, (_, index) => ({
    column: -14 + index % 14, row: -12 + Math.floor(index / 14), kind: 'hill' as const,
    ...level === 2 ? { level } : {},
  }))
  const path = buildTrackGeometry({
    routeKind: 'point-to-point',
    points: [
      { x: -300, y: 0, surface: 'street' },
      { x: 0, y: 0, surface: 'street' },
      { x: 300, y: 0, surface: 'street' },
    ],
    terrain: { cellSize: 32, cells },
  }).path
  return path
}

function elevation(level: 1 | 2) {
  return new TerrainElevation(roadPath(level))
}

describe('Terrain elevation projection', () => {
  it('lifts level two higher than level one while protecting the road center', () => {
    const first = elevation(1)
    const second = elevation(2)
    expect(first.vertex(-208, -240)).toBeGreaterThan(0)
    expect(second.vertex(-208, -240)).toBeGreaterThan(first.vertex(-208, -240))
    expect(second.vertex(-192, 0)).toBe(0)
  })

  it('updates anchors when the camera moves and is idempotent for one camera pose', () => {
    const anchor = elevation(2).anchor(-208, -240)
    anchor.project(0, 0)
    const first = { x: anchor.x, y: anchor.y }
    anchor.project(0, 0)
    expect(anchor).toMatchObject(first)
    anchor.project(-200, 160)
    expect({ x: anchor.x, y: anchor.y }).not.toEqual(first)
    const moved = { x: anchor.x, y: anchor.y }
    anchor.project(-200, 160)
    expect(anchor).toMatchObject(moved)
  })

  it('stays continuous across a terrain grid edge at negative coordinates', () => {
    const field = elevation(2)
    const before = field.anchor(-192 - 0.001, -240)
    const after = field.anchor(-192 + 0.001, -240)
    before.project(0, 0)
    after.project(0, 0)
    expect(before.x).toBeCloseTo(after.x, 2)
    expect(before.y).toBeCloseTo(after.y, 2)
    expect(field.vertex(-208, -240)).toBeGreaterThan(0)
  })
})

const frame = { u0: .125, v0: .875, u1: .375, v1: .625 }

describe('Race terrain atlas surface', () => {
  it('skips snow, disabled motion and flat tracks', () => {
    const path = roadPath(2)
    expect(terrainElevation(path, 'none', true)).toBeInstanceOf(TerrainElevation)
    expect(terrainElevation(path, 'none', false)).toBeUndefined()
    expect(terrainElevation(path, 'snow', true)).toBeUndefined()
    const flat = buildTrackGeometry({ terrain: EMPTY_TERRAIN, routeKind: 'point-to-point', points: [
      { x: 0, y: 0, surface: 'street' }, { x: 500, y: 0, surface: 'street' },
    ] }).path
    expect(terrainElevation(flat, 'none', true)).toBeUndefined()
  })

  it('keeps every page seam closed and preserves the gutter-trimmed UVs through turns', () => {
    const field = elevation(2)
    const a = new TerrainPatch({ x: -2, y: -1, variant: 0 }, field)
    const b = new TerrainPatch({ x: -1, y: -1, variant: 0 }, field)
    const left: number[] = [], right: number[] = []
    a.bind(left, frame)
    b.bind(right, frame)
    for (const cx of [-800, -256, 90]) {
      a.project(left, cx, -128)
      b.project(right, cx, -128)
      for (let row = 0; row <= 8; row++) {
        const at = row * 9 * 4
        expect(left.slice(at + 32, at + 34)).toEqual(right.slice(at, at + 2))
      }
      expect(right.slice(2, 4)).toEqual([frame.u0, frame.v0])
      expect(right.slice(-2)).toEqual([frame.u1, frame.v1])
    }
  })

  it.each([1, 2] as const)('keeps level %i square as it crosses the camera, including off-grid anchors', level => {
    const field = elevation(level)
    const patch = new TerrainPatch({ x: -1, y: -2, variant: 0 }, field)
    const points: number[] = []
    patch.bind(points, frame)
    // Column 1, row 6. All four vertices lie on the open plateau.
    const start = (6 * 9 + 1) * 4
    const a = field.anchor(-218, -312.25)
    const b = field.anchor(-186, -280.25)
    const width = (cx: number, cy: number) => {
      patch.project(points, cx, cy)
      a.project(cx, cy)
      b.project(cx, cy)
      const side = Number(points[start + 4]) - Number(points[start])
      expect(side).toBeGreaterThan(32)
      expect(Number(points[start + 37]) - Number(points[start + 1])).toBeCloseTo(side, 5)
      expect(points[start + 5]).toBe(points[start + 1])
      expect(points[start + 36]).toBe(points[start])
      expect(b.x - a.x).toBeCloseTo(side, 5)
      expect(b.y - a.y).toBeCloseTo(side, 5)
      return side
    }
    expect(width(-208, -304)).toBeCloseTo(width(-520, -520), 5)
  })

  it('holds the 100/108/118 rates through wide views, zooms and turns', () => {
    const view = { centerX: -2000, centerY: -300, width: 3840, height: 1080, zoom: 1, minimumZoom: 1, rotation: 0 }
    const shift = (level: 1 | 2) => {
      const field = elevation(level)
      const point = field.anchor(-207.25, -303.75)
      field.setView(view)
      point.project(view.centerX, view.centerY)
      const dx = point.x + 207.25
      expect(dx).toBeGreaterThan(0)
      expect(dx).toBeCloseTo((-207.25 - view.centerX) * (level === 1 ? .08 : .18), 4)
      field.setView({ ...view, rotation: Math.PI / 2, zoom: 1.3 })
      point.project(view.centerX, view.centerY)
      expect(point.x + 207.25).toBeCloseTo(dx, 5)
      return dx
    }
    expect(shift(2) / shift(1)).toBeCloseTo(18 / 8, 5)
  })

  it.each([106, 108, 110, 112])('moves a selected level by %i px per 100 px and leaves the race default intact', rate => {
    const path = roadPath(2)
    const field = new TerrainElevation(path, { level1: 100, level2: rate })
    const point = field.anchor(-208, -240)
    point.project(-208, -240)
    const y = point.y
    point.project(-208, -340)
    expect(point.y - y + 100).toBeCloseTo(rate, 5)
    expect(field.vertex(-192, 0)).toBe(0)
    expect(new TerrainElevation(path).vertex(-192, -256)).toBeCloseTo(.18, 5)
  })

  it.each([[8, 8, 0], [24, 24, 40]])('projects the anchor at (%i,%i) on its own triangle', (x, y, corner) => {
    const field = elevation(2)
    const patch = new TerrainPatch({ x: -1, y: -1, variant: 0 }, field)
    const points: number[] = []
    patch.bind(points, frame)
    patch.project(points, -100, -123)
    const anchor = field.anchor(-256 + x, -256 + y)
    anchor.project(-100, -123)
    const expected = (i: number) => Number(points[corner + i]) * .5 + Number(points[4 + i]) * .25 + Number(points[36 + i]) * .25
    expect(anchor.x).toBeCloseTo(expected(0), 5)
    expect(anchor.y).toBeCloseTo(expected(1), 5)
  })

  it.each([
    ['grass', 'grass-boulder'], ['cityscape', 'city-house'], ['desert', 'desert-cactus'], ['kids-room', 'kids-teddy'],
  ] as const)('uses projected %s cover even outside the original core', (environmentId, kind) => {
    const field = elevation(2)
    const cover = manualSceneryCover({ environmentId, trees: [],
      scenery: [{ kind, x: -208, y: -240 }] }, field)
    const point = { x: -155, y: -240 }
    field.centerY = point.y
    field.centerX = -500
    expect(cover?.(point)).toBe(true)
    field.centerX = 100
    expect(cover?.(point)).toBe(false)
  })
})
