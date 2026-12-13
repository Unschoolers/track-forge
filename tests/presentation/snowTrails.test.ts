import { requireFixture } from '../fixtures/requireFixture'
import { describe, expect, it } from 'vitest'
import { SnowTrailSampler, rearSnowWheels, snowTrailChunks, type TrackVehicle } from '@/presentation/snowTrails'

const car: TrackVehicle = { id: 'car', x: 0, y: 0, angle: 0, speed: 200, slip: 0, braking: false, grounded: true, structureRunId: null, finishedAt: null, currentSurface: 'grass' }
const snow = () => true

describe('persistent snow tracks', () => {
  it('writes two rear wheel paths for player and rival identities with stronger drift and braking', () => {
    const sampler = new SnowTrailSampler()
    expect(rearSnowWheels(car)).toEqual([{ x: -10, y: -7 }, { x: -10, y: 7 }])
    expect(sampler.sample(car, snow, .05)).toEqual([])
    expect(sampler.sample({ ...car, id: 'rival' }, snow, .05)).toEqual([])
    expect(sampler.sample({ ...car, x: 1 }, snow, .05)).toEqual([])
    const normal = sampler.sample({ ...car, x: 10 }, snow, .05)
    const drift = sampler.sample({ ...car, id: 'rival', x: 10, slip: 60, braking: true }, snow, .05)
    expect(normal).toHaveLength(2)
    expect(drift).toHaveLength(2)
    expect(requireFixture(drift[0]).width).toBeGreaterThan(requireFixture(normal[0]).width)
    expect(requireFixture(drift[0]).strength).toBeGreaterThan(requireFixture(normal[0]).strength)
  })
  it('breaks trails at airborne, structure, dry/water and recovery transitions', () => {
    const sampler = new SnowTrailSampler()
    sampler.sample(car, snow, .05)
    expect(sampler.sample({ ...car, x: 1000 }, snow, .05)).toEqual([])
    expect(sampler.sample({ ...car, x: 1010, grounded: false }, snow, .05)).toEqual([])
    expect(sampler.sample({ ...car, x: 1020 }, snow, .05)).toEqual([])
    expect(sampler.sample({ ...car, x: 1030, structureRunId: 'bridge' }, snow, .05)).toEqual([])
    expect(sampler.sample({ ...car, x: 1040 }, snow, .05)).toEqual([])
    expect(sampler.sample({ ...car, x: 1050 }, point => point.x !== 1035, .05)).toEqual([])
    expect(sampler.sample({ ...car, x: 1060 }, () => false, .05)).toEqual([])
    expect(sampler.sample({ ...car, x: 1070 }, snow, .05)).toEqual([])
  })
  it('covers both sides of chunk seams including negative coordinates', () => {
    expect(snowTrailChunks({ from: { x: -4, y: 100 }, to: { x: 4, y: 100 }, width: 4, strength: .3 }))
      .toEqual([{ x: -1, y: 0 }, { x: 0, y: 0 }])
  })
})

it('breaks the two tire paths at material boundaries instead of dragging the old color across them', () => {
  const sampler = new SnowTrailSampler()
  const material = (point: { x: number }) => point.x < 0 ? 'grass' as const : 'carpet' as const
  sampler.sample(car, material, .05)
  expect(sampler.sample({ ...car, x: 8 }, material, .05)).toEqual(expect.arrayContaining([expect.objectContaining({ material: 'grass' })]))
  expect(sampler.sample({ ...car, x: 12 }, material, .05)).toEqual([])
  const carpet = sampler.sample({ ...car, x: 20 }, material, .05)
  expect(carpet).toHaveLength(2)
  expect(carpet.every(segment => segment.material === 'carpet' && segment.from.x >= 0)).toBe(true)
})

it('does not bridge a narrow water gap between valid terrain contacts', () => {
  const sampler = new SnowTrailSampler()
  const material = (point: { x: number }) => point.x === -5 ? undefined : 'sand' as const
  sampler.sample(car, material, .05)
  expect(sampler.sample({ ...car, x: 10 }, material, .05)).toEqual([])
})
