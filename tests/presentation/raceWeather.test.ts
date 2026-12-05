import { describe, expect, it } from 'vitest'
import { isWeatherId, nextWeather, weatherDefinition } from '@/domain/race/weather'
import { lightningIntensity, rainDrop, wetLampPatches, wetRoadPatches } from '@/presentation/raceWeather'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'

describe('race weather presentation', () => {
  it('defaults to clear and has an exhaustive cycling registry', () => {
    expect(weatherDefinition().precipitation).toBe('none')
    expect(nextWeather(nextWeather('clear'))).toBe('clear')
    expect(isWeatherId('snowstorm')).toBe(false)
  })

  it('uses a single bounded exposure pulse and respects reduced motion', () => {
    const storm = weatherDefinition('thunderstorm')
    expect(lightningIntensity(5.18, storm, false)).toBeCloseTo(1)
    expect(lightningIntensity(6, storm, false)).toBe(0)
    expect(lightningIntensity(18.18, storm, false)).toBeCloseTo(1)
    expect(lightningIntensity(5.18, storm, true)).toBe(0)
    expect(lightningIntensity(5.18, weatherDefinition(), false)).toBe(0)
  })

  it('generates deterministic normalized rain coordinates', () => {
    for (let index = 0; index < 84; index++) {
      const drop = rainDrop(index, 123.45)
      expect(drop).toEqual(rainDrop(index, 123.45))
      expect(drop.x).toBeGreaterThanOrEqual(0)
      expect(drop.x).toBeLessThan(1)
      expect(drop.y).toBeGreaterThanOrEqual(0)
      expect(drop.y).toBeLessThan(1)
    }
  })

  it('anchors warm reflections to actual ground-road lamp distances', () => {
    const geometry = new TrackGeometryService().get(createStarterTrack(asTrackId('lamp-wet'), 1))
    const street = geometry.ribbon.map(sample => ({ ...sample, surface: 'street' as const, center: { ...sample.center, structure: 'surface' as const } }))
    const lamp = { pathDistance: street[3]?.center.distance ?? 0, side: 1 as const, bridge: false }
    const patches = wetLampPatches(street, [lamp])
    expect(patches).toHaveLength(1)
    expect(patches[0]?.tone).toBe('warm')
    expect(wetLampPatches(street, [{ ...lamp, bridge: true }])).toEqual([])
    expect(wetLampPatches(street.map(sample => ({ ...sample, surface: 'ice' as const })), [lamp])).toEqual([])
  })

  it('bounds road glint geometry and excludes dirt and bridge surfaces', () => {
    const geometry = new TrackGeometryService().get(createStarterTrack(asTrackId('wet'), 1))
    const street = geometry.ribbon.map(sample => ({ ...sample, surface: 'street' as const, center: { ...sample.center, structure: 'surface' as const } }))
    expect(wetRoadPatches(street, 10).length).toBeGreaterThan(0)
    expect(wetRoadPatches(street, 10).length).toBeLessThanOrEqual(10)
    expect(wetRoadPatches(street.map(sample => ({ ...sample, surface: 'dirt' as const })))).toEqual([])
    expect(wetRoadPatches(street.map(sample => ({ ...sample, center: { ...sample.center, structure: 'overpass' as const } })))).toEqual([])
  })
})
