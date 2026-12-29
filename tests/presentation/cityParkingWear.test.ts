import { expect, it } from 'vitest'
import { parkingLayout } from '@/presentation/environments/cityParkingWear'

it('varies wear by location and keeps shared parking edges aligned across negative coordinates', () => {
  const sample = parkingLayout({ x: -1, y: 1 })
  const row = Array.from({ length: 16 }, (_, x) => parkingLayout({ x, y: 1 }))
  expect(new Set(row.map(tile => tile.drainX !== undefined)).size).toBe(2)
  expect(new Set(row.map(tile => tile.oilX)).size).toBeGreaterThan(3)
  expect(row.every(tile => tile.flipY === sample.flipY)).toBe(true)
  expect(parkingLayout({ x: -1, y: 0 }).flipX).toBe(sample.flipX)
  const repeat = parkingLayout({ x: -1, y: 1 })
  expect([repeat.drainX, repeat.oilX, repeat.oilY, repeat.random()])
    .toEqual([sample.drainX, sample.oilX, sample.oilY, sample.random()])
})
