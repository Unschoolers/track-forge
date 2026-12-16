import { expect, it } from 'vitest'
import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import { createBucketDistanceLookup, type RoadSegment, type SegmentBuckets } from '@/domain/terrain/terrainDistanceLookup'

function reference(buckets: SegmentBuckets<RoadSegment>, position: Vector2, coordinate: { column: number; row: number }, radius: number) {
  let squared = Infinity, offsetX = 0, offsetY = 0
  for (let column = coordinate.column - radius; column <= coordinate.column + radius; column++) {
    for (let row = coordinate.row - radius; row <= coordinate.row + radius; row++) {
      for (const segment of buckets.get(`${column}:${row}`) ?? []) {
        const dx = segment.end.x - segment.start.x
        const dy = segment.end.y - segment.start.y
        const lengthSquared = dx * dx + dy * dy
        const ratio = lengthSquared <= 0.000_001 ? 0
          : clamp(((position.x - segment.start.x) * dx + (position.y - segment.start.y) * dy) / lengthSquared, 0, 1)
        const x = position.x - (segment.start.x + dx * ratio)
        const y = position.y - (segment.start.y + dy * ratio)
        const distanceSquared = x * x + y * y
        if (distanceSquared >= squared) continue
        squared = distanceSquared; offsetX = x; offsetY = y
      }
    }
  }
  const distance = Math.sqrt(squared)
  return { distance, gradient: Number.isFinite(distance) && distance > 0.000_001
    ? { x: offsetX / distance, y: offsetY / distance } : { x: 0, y: 0 } }
}

it('matches the original projection and tie order across duplicate segments, radii and cache revisits', () => {
  const low = { start: { x: -8, y: -2 }, end: { x: 8, y: -2 } }
  const high = { start: { x: -8, y: 2 }, end: { x: 8, y: 2 } }
  const point = { start: { x: 9, y: 9 }, end: { x: 9, y: 9 } }
  const buckets = new Map<string, readonly RoadSegment[]>([
    ['-1:0', [low]], ['0:0', [high, low]], ['0:1', [high, point]], ['1:1', [point]],
  ])
  const sample = createBucketDistanceLookup(buckets)
  const tie = sample({ x: 0, y: 0 }, { column: 0, row: 0 }, 1)
  expect(tie).toEqual({ distance: 2, gradient: { x: 0, y: 1 } })
  const coordinates = [{ column: 0, row: 0 }, { column: 1, row: 1 }, { column: 99, row: 99 }, { column: 0, row: 0 }]
  for (const coordinate of coordinates) {
    for (const radius of [1, 0, 2, 1]) {
      for (const position of [{ x: 0, y: 0 }, { x: 8, y: 1 }, { x: 9, y: 9 }, { x: -10, y: -2 }, { x: 3.21, y: 1.7 }]) {
        expect(sample(position, coordinate, radius)).toEqual(reference(buckets, position, coordinate, radius))
      }
    }
  }
})
