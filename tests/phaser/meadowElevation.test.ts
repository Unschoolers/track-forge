import { describe, expect, it } from 'vitest'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { manualSceneryCover } from '@/phaser/rendering/sceneryCover'
import { MeadowPatch } from '@/phaser/rendering/meadowSurface'
import { MeadowElevation, meadowElevation } from '@/phaser/rendering/meadowElevation'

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
  return new MeadowElevation(roadPath(level))
}

describe('Meadow elevation projection', () => {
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

describe('Meadow atlas surface', () => {
  it('skips other environments, snow, disabled motion and flat tracks', () => {
    const path = roadPath(2)
    expect(meadowElevation(path, 'grass', 'none', true)).toBeInstanceOf(MeadowElevation)
    expect(meadowElevation(path, 'grass', 'none', false)).toBeUndefined()
    expect(meadowElevation(path, 'desert', 'none', true)).toBeUndefined()
    expect(meadowElevation(path, 'grass', 'snow', true)).toBeUndefined()
    const flat = buildTrackGeometry({ terrain: EMPTY_TERRAIN, routeKind: 'point-to-point', points: [
      { x: 0, y: 0, surface: 'street' }, { x: 500, y: 0, surface: 'street' },
    ] }).path
    expect(meadowElevation(flat, 'grass', 'none', true)).toBeUndefined()
  })

  it('keeps every page seam closed and preserves the gutter-trimmed UVs through turns', () => {
    const field = elevation(2)
    const a = new MeadowPatch({ x: -2, y: -1, variant: 0 }, field)
    const b = new MeadowPatch({ x: -1, y: -1, variant: 0 }, field)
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

  it.each([[8, 8, 0], [24, 24, 40]])('projects the anchor at (%i,%i) on its own triangle', (x, y, corner) => {
    const field = elevation(2)
    const patch = new MeadowPatch({ x: -1, y: -1, variant: 0 }, field)
    const points: number[] = []
    patch.bind(points, frame)
    patch.project(points, -100, -123)
    const anchor = field.anchor(-256 + x, -256 + y)
    anchor.project(-100, -123)
    const expected = (i: number) => Number(points[corner + i]) * .5 + Number(points[4 + i]) * .25 + Number(points[36 + i]) * .25
    expect(anchor.x).toBeCloseTo(expected(0), 5)
    expect(anchor.y).toBeCloseTo(expected(1), 5)
  })

  it('uses the projected rock for player cover even outside the original core', () => {
    const field = elevation(2)
    const cover = manualSceneryCover({ environmentId: 'grass', trees: [],
      scenery: [{ kind: 'grass-boulder', x: -208, y: -240 }] }, field)
    const point = { x: -174, y: -240 }
    field.centerY = point.y
    field.centerX = -500
    expect(cover?.(point)).toBe(true)
    field.centerX = 100
    expect(cover?.(point)).toBe(false)
  })
})
