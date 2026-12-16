import { expect, it } from 'vitest'
import type { Vector2 } from '@/domain/model'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildRoadPath, nearestPathPoint, type RoadPath, type NearestPathPoint } from '@/domain/track/pathBuilder'

function reference(path: RoadPath, target: Vector2, start = 0, range = Infinity) {
  let result: NearestPathPoint | undefined
  function inspect(index: number) {
    const point = path.points[index]
    if (!point) return
    const distance = Math.hypot(target.x - point.x, target.y - point.y)
    if (!result || distance < result.distance) result = { index, point, distance }
  }
  if (!Number.isFinite(range)) path.points.forEach((_, index) => { inspect(index) })
  else if (path.closed) {
    const count = path.points.length
    const center = ((Math.round(start) % count) + count) % count
    const radius = Math.min(count - 1, Math.max(0, Math.ceil(range)))
    for (let offset = -radius; offset <= radius; offset++) inspect((center + offset + count) % count)
  } else {
    const from = Math.max(0, Math.floor(start - range))
    const to = Math.min(path.points.length - 1, Math.ceil(start + range))
    for (let index = from; index <= to; index++) inspect(index)
  }
  return result
}

it('preserves exact distance and first-wins traversal through open and wrapped route windows', () => {
  const path = buildRoadPath([
    { x: -100, y: -40, surface: 'street' },
    { x: 150, y: 100, surface: 'street' },
    { x: -100, y: 100, surface: 'street' },
    { x: 150, y: -40, surface: 'street' },
  ], EMPTY_TERRAIN, Infinity, 'point-to-point')
  const targets = [{ x: 25, y: 30 }, { x: -100, y: -40 }, { x: 500, y: -180 }, { x: 0, y: 0 }]
  for (const closed of [false, true]) {
    const route = { ...path, closed }
    for (const target of targets) {
      for (const start of [-4, 0, 3.5, path.points.length - 1, path.points.length + 4]) {
        for (const range of [0, 0.5, 4, 80, -1, Infinity]) {
          expect(nearestPathPoint(route, target, start, range)).toEqual(reference(route, target, start, range))
        }
      }
    }
  }
})

it('keeps the first visited sample when the center seed is equally close', () => {
  const path = buildRoadPath([{ x: 0, y: 0, surface: 'street' }, { x: 100, y: 0, surface: 'street' }], EMPTY_TERRAIN, Infinity, 'point-to-point')
  const template = path.points[0]
  if (!template) throw new Error('Missing path fixture')
  const route = { ...path, points: [{ ...template, x: -1 }, { ...template, x: 1 }, { ...template, x: 2 }] }
  expect(nearestPathPoint(route, { x: 0, y: 0 }, 1, 1)?.index).toBe(0)
  expect(nearestPathPoint({ ...route, closed: true }, { x: 0, y: 0 }, 1, 1)?.index).toBe(0)
  expect(nearestPathPoint({ ...route, points: [] }, { x: 0, y: 0 }, 1, 1)).toBeUndefined()
})
