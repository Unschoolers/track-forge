import { describe, expect, it } from 'vitest'
import { ROAD_DECORATIONS } from '@/domain/track/roadDecoration'
import { zoneKindsForEnvironment, type ZoneKind } from '@/domain/track/sceneryZones'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { MATERIAL_CELLS } from '@/presentation/environments/environmentPolishAtlas'
import { TERRAIN_MATERIAL_REFERENCES } from '@/presentation/environments/terrainMaterialReferences'
import { availableDecorationBrush, decorationChoicesForEnvironment, zoneDefinition } from '@/presentation/environments/zones'

const ENVIRONMENTS = ['grass', 'cityscape', 'desert', 'kids-room'] as const satisfies readonly TrackEnvironmentId[]
const cell = (kind: ZoneKind, x = 0) => ({ x, y: 0, kind, density: 80, seed: 2 })

describe('zone track presentation contract', () => {
  it.each(ENVIRONMENTS)('pairs each %s zone with existing decorations and the owning theme’s terrain', environment => {
    for (const kind of zoneKindsForEnvironment(environment)) {
      const definition = zoneDefinition(environment, kind)
      expect(definition.trackDecorations.length).toBeGreaterThan(0)
      expect(new Set(definition.trackDecorations).size).toBe(definition.trackDecorations.length)
      expect(definition.trackDecorations.every(decoration => ROAD_DECORATIONS.includes(decoration))).toBe(true)
      expect(definition.terrain).toBe(TERRAIN_MATERIAL_REFERENCES[environment])
    }
  })

  it.each(ENVIRONMENTS)('uses the real %s water sheet and cell', environment => {
    const { water } = zoneDefinition(environment, 'spectators').terrain
    if (environment === 'grass') {
      expect(water).toEqual({ sheet: 'meadowWater', cell: [0, 0] })
    } else {
      expect(water).toEqual({ sheet: 'water', cell: MATERIAL_CELLS[environment] })
    }
  })

  it('combines the base with distinct active-zone choices in road decoration order', () => {
    const zones = [cell('forest'), cell('forest', 1), cell('rocky', 2)] as const
    const choices = decorationChoicesForEnvironment('grass', zones)
    expect(choices).toEqual(['crosswalk', 'arrows', 'chevrons', 'cones', 'cones-left', 'cones-right', 'curbs'])
    expect(decorationChoicesForEnvironment('grass', zones)).toBe(choices)
    expect(decorationChoicesForEnvironment('grass', [])).toEqual(['crosswalk', 'arrows', 'cones', 'curbs'])
  })

  it('keeps the complete Cityscape base and limits City markings to suitable environments', () => {
    const strip = [cell('desert-strip')]
    expect(decorationChoicesForEnvironment('cityscape', [])).toEqual(ROAD_DECORATIONS)
    const docks = decorationChoicesForEnvironment('cityscape', [cell('city-industrial')])
    expect(docks).toContain('patches')
    expect(docks).not.toContain('bus-stop')
    expect(docks).not.toContain('intersection')
    expect(decorationChoicesForEnvironment('desert', strip)).toEqual([
      'crosswalk', 'arrows', 'highway', 'cones', 'curbs', 'parking', 'intersection',
    ])
    const kidsZones = [...strip, ...zoneKindsForEnvironment('kids-room').map((kind, index) => cell(kind, index + 1))]
    expect(decorationChoicesForEnvironment('kids-room', kidsZones)).toEqual([
      'crosswalk', 'arrows', 'chevrons', 'cones', 'cones-left', 'cones-right', 'curbs',
    ])
  })

  it('uses the active first choice when an environment switch leaves a stale brush', () => {
    const choices = decorationChoicesForEnvironment('kids-room', [])
    expect(availableDecorationBrush(choices, 'parking')).toBe('crosswalk')
    expect(availableDecorationBrush(choices, 'curbs')).toBe('curbs')
    expect(availableDecorationBrush(choices, 'erase')).toBe('erase')
  })
})
