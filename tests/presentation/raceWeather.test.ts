import { describe, expect, it } from 'vitest'
import { isWeatherId, nextWeather, weatherDefinition } from '@/domain/race/weather'
import { lightningIntensity, createRainRandom } from '@/presentation/raceWeather'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { planWetRoadMask, wetRoadQuads } from '@/presentation/wetRoadMask'

describe('race weather presentation', () => {
  it('defaults to clear and has an exhaustive cycling registry', () => {
    expect(weatherDefinition().precipitation).toBe('none')
    expect(nextWeather('clear')).toBe('thunderstorm')
    expect(nextWeather('thunderstorm')).toBe('snowstorm')
    expect(nextWeather('snowstorm')).toBe('clear')
    expect(isWeatherId('snowstorm')).toBe(true)
    expect(weatherDefinition('snowstorm')).toMatchObject({ precipitation: 'snow', surfaceWeathering: 'snow', roadWetness: 0, lightning: false, vehicleBehavior: { wheelContact: 'snow' } })
    expect(weatherDefinition('thunderstorm').vehicleBehavior.wheelContact).toBe('water')
    expect(weatherDefinition('clear').vehicleBehavior.wheelContact).toBe('none')
  })

  it('uses a single bounded exposure pulse and respects reduced motion', () => {
    const storm = weatherDefinition('thunderstorm')
    expect(lightningIntensity(5.18, storm, false)).toBeCloseTo(1)
    expect(lightningIntensity(6, storm, false)).toBe(0)
    expect(lightningIntensity(18.18, storm, false)).toBeCloseTo(1)
    expect(lightningIntensity(5.18, storm, true)).toBe(0)
    expect(lightningIntensity(5.18, weatherDefinition(), false)).toBe(0)
  })

  it('keeps seeded rain streams independent, deterministic and normalized', () => {
    const a = createRainRandom(17)
    const b = createRainRandom(17)
    const other = createRainRandom(29)
    const first = Array.from({ length: 84 }, a)
    expect(first).toEqual(Array.from({ length: 84 }, b))
    expect(first).not.toEqual(Array.from({ length: 84 }, other))
    expect(first.every(value => value >= 0 && value < 1)).toBe(true)
    expect(new Set(first).size).toBe(84)
  })

  it('clips puddles to grounded street while allowing a bounded daytime verge mask', () => {
    const geometry = new TrackGeometryService().get(createStarterTrack(asTrackId('wet'), 1))
    const street = geometry.ribbon.map(sample => ({ ...sample, surface: 'street' as const, center: { ...sample.center, structure: 'surface' as const } }))
    const grounded = { ...geometry, ribbon: street }
    const quads = wetRoadQuads(grounded)
    expect(quads.length).toBeGreaterThan(0)
    const plan = planWetRoadMask(quads, 1024)
    if (!plan || !quads[0]) throw new Error('Missing street mask')
    expect(plan.width).toBeLessThanOrEqual(1024)
    expect(plan.height).toBeLessThanOrEqual(1024)
    expect(plan.origin.x).toBeLessThan(quads[0].road[0].x)
    const verge = planWetRoadMask(quads, 1024, 'edge')
    if (!verge) throw new Error('Missing verge mask')
    expect(verge.origin.x).toBeLessThan(plan.origin.x)
    expect(verge.extent.y).toBeGreaterThan(plan.extent.y)
    expect(Math.max(verge.width, verge.height)).toBeLessThanOrEqual(1024)
    const enlarge = (p: { x: number; y: number }) => ({ x: p.x * 500, y: p.y * 500 })
    const huge = quads.map(quad => ({ ...quad, road: [enlarge(quad.road[0]), enlarge(quad.road[1]), enlarge(quad.road[2]), enlarge(quad.road[3])] as const }))
    const high = planWetRoadMask(huge, 2048)
    expect(Math.max(high?.width ?? 0, high?.height ?? 0)).toBe(2048)
    expect(wetRoadQuads({ ...grounded, ribbon: street.map(sample => ({ ...sample, surface: 'dirt' as const })) })).toEqual([])
    expect(wetRoadQuads({ ...grounded, ribbon: street.map(sample => ({ ...sample, center: { ...sample.center, structure: 'overpass' as const } })) })).toEqual([])
    expect(planWetRoadMask([], 2048)).toBeUndefined()
  })
})
