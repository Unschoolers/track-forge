import { describe, expect, it } from 'vitest'
import { clamp } from '@/domain/geometry/math'
import { signedTrunkSampleDelta, splitRoutes, splitSample, type SplitRoute } from '@/domain/race/splitRouteGeometry'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import type { RoadPath } from '@/domain/track/roadPathTypes'
import { requireFixture } from '../fixtures/requireFixture'

const road = (x: number, y: number) => ({ x, y, surface: 'street' as const, curve: 'corner' as const })

function pathWithOverlappingForks(closed: boolean): RoadPath {
  const trunk = buildRoadPath([road(0, 0), road(1_000, 0)], EMPTY_TERRAIN, undefined, 'point-to-point')
  const points = trunk.points.slice(0, 48)
  const splits = [
    { id: 'z-first', entryIndex: 2, exitIndex: 21, offset: 85 },
    { id: 'a-second', entryIndex: 2, exitIndex: 24, offset: -85 },
    { id: 'near-end', entryIndex: 28, exitIndex: 46, offset: 85 },
  ].map(({ id, entryIndex, exitIndex, offset }) => {
    const entry = requireFixture(points[entryIndex])
    const exit = requireFixture(points[exitIndex])
    const path = buildRoadPath([road(entry.x, 0), road(entry.x + 18, offset), road(exit.x - 18, offset), road(exit.x, 0)],
      EMPTY_TERRAIN, undefined, 'point-to-point')
    return { id, entryIndex, exitIndex, path }
  })
  return { ...trunk, closed, points, splits }
}

function scanForks(path: RoadPath, routes: readonly SplitRoute[], index: number, reversed: boolean) {
  const approaches = []
  const junctions = []
  let closest = 40
  let nextFork: { route: SplitRoute; gap: number } | undefined
  const direction = reversed ? -1 : 1
  for (const route of routes) {
    const { split, alternate } = route
    const mouth = reversed ? route.reverse : route.forward
    const entry = reversed ? split.exitIndex : split.entryIndex
    const fromEntry = signedTrunkSampleDelta(path, entry, index) * direction
    const mouthDistance = Math.abs(entry - split.entryIndex - mouth.originalIndex)
    if (fromEntry >= -4 && fromEntry <= mouthDistance + 4) {
      const start = reversed ? alternate.points.length - 1 : 0
      const ratio = clamp(fromEntry / Math.max(1, mouthDistance), 0, 1)
      approaches.push({ split, index: Math.round(start + ratio * (mouth.alternateIndex - start)) })
    }
    const toMouth = signedTrunkSampleDelta(path, index, split.entryIndex + mouth.originalIndex)
    if (Math.abs(toMouth) <= 10) junctions.push(route)
    const gap = signedTrunkSampleDelta(path, index, entry) * direction
    if (gap >= 0 && gap <= closest) {
      nextFork = { route, gap }
      closest = gap
    }
  }
  return { approaches, junctions, nextFork }
}

describe('directional split sample index', () => {
  it.each([
    { closed: false, reversed: false }, { closed: false, reversed: true },
    { closed: true, reversed: false }, { closed: true, reversed: true },
  ])('matches ordered scanning at overlapping forks and track ends ($closed, $reversed)', ({ closed, reversed }) => {
    const path = pathWithOverlappingForks(closed)
    const routes = [...splitRoutes(path).values()]
    expect(routes.map(route => route.split.id)).toEqual(['z-first', 'a-second', 'near-end'])
    const samples = path.points.map((_, index) => splitSample(path, reversed, index))
    expect(samples.some(sample => (sample?.approaches?.length ?? 0) > 1)).toBe(true)
    expect(samples.some(sample => (sample?.junctions?.length ?? 0) > 1)).toBe(true)
    for (const [index, sample] of samples.entries()) {
      const expected = scanForks(path, routes, index, reversed)
      expect(sample?.approaches ?? []).toEqual(expected.approaches)
      expect(sample?.junctions ?? []).toEqual(expected.junctions)
      expect(sample?.nextFork?.route).toBe(expected.nextFork?.route)
    }
  })
})
