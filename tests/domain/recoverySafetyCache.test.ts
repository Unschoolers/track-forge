import { expect, it, vi } from 'vitest'
import { buildRoadPath, type RoadPath } from '@/domain/track/pathBuilder'
import { hasSafeOverpassSupport, isSafeRoadRecoverySample } from '@/domain/track/waterExposure'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'

const controls = [
  { x: -600, y: 16, surface: 'street', curve: 'corner' },
  { x: 0, y: 16, surface: 'street', curve: 'corner', structure: 'overpass' },
  { x: 1800, y: 16, surface: 'street', curve: 'corner' },
  { x: 2400, y: 16, surface: 'street', curve: 'corner', structure: 'jump' },
  { x: 3000, y: 16, surface: 'street', curve: 'corner' },
] as const

function reference(path: RoadPath, index: number): boolean {
  const point = path.points[index]
  if (!point || point.structure === 'jump') return false
  const surface = path.roadSurface.at(index, point)
  return surface.material !== 'water' || hasSafeOverpassSupport(point, surface)
}

it('retains both safe and unsafe recovery decisions with exact road projection', () => {
  const path = buildRoadPath(controls, {
    cellSize: 32,
    cells: Array.from({ length: 65 }, (_, i) => ({ column: i - 18, row: 0, kind: 'water' as const })),
  }, Infinity, 'point-to-point')
  const at = vi.fn(path.roadSurface.at)
  const observed = { ...path, roadSurface: { ...path.roadSurface, at } }
  const expected = path.points.map((_, index) => reference(path, index))
  expect(expected).toContain(true)
  expect(expected).toContain(false)
  const actual = path.points.map((_, index) => isSafeRoadRecoverySample(observed, index))
  expect(actual).toEqual(expected)
  const calls = at.mock.calls.length
  expect(calls).toBeGreaterThan(0)
  for (let index = expected.length - 1; index >= 0; index--) {
    expect(isSafeRoadRecoverySample(observed, index)).toBe(expected[index])
  }
  for (const invalid of [-1, 0.5, expected.length, NaN, Infinity]) {
    expect(isSafeRoadRecoverySample(observed, invalid)).toBe(false)
  }
  expect(at).toHaveBeenCalledTimes(calls)

  const dry = buildRoadPath(controls, EMPTY_TERRAIN, Infinity, 'point-to-point')
  const rebuilt = dry.points.map((_, index) => isSafeRoadRecoverySample(dry, index))
  expect(rebuilt).toEqual(dry.points.map((_, index) => reference(dry, index)))
  expect(rebuilt).not.toEqual(expected)
})
