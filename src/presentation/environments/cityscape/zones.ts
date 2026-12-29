import type { CITY_ZONE_KINDS } from '@/domain/track/sceneryZones'
import { CROWD_RULE, type ZoneDefinition } from '../zones/types'
import { TERRAIN_MATERIAL_REFERENCES } from '../terrainMaterialReferences'

const BLOCK_PERIOD = 4

export const CITY_ZONES = {
  'city-old-town': {
    short: 'Old town', full: 'Old Town', guidance: 'Add homes and gardens', thumbnail: 'old-town-block',
    trackDecorations: ['crosswalk', 'bus-stop', 'parking'], terrain: TERRAIN_MATERIAL_REFERENCES.cityscape,
    rules: [
      { feature: 'old-town-block', chance: 1, minSize: 113, maxSize: 120, gridPeriod: BLOCK_PERIOD },
      { feature: 'tree', chance: .48, edgeChance: .38, minSize: 56, maxSize: 88 },
      { feature: 'shrub', chance: .24, edgeChance: .31, minSize: 18, maxSize: 30 },
    ],
  },
  'city-downtown': {
    short: 'Downtown', full: 'Downtown', guidance: 'Place commercial towers', thumbnail: 'downtown-block',
    trackDecorations: ['crosswalk', 'arrows', 'intersection'], terrain: TERRAIN_MATERIAL_REFERENCES.cityscape,
    rules: [
      { feature: 'downtown-block', chance: 1, minSize: 113, maxSize: 120, gridPeriod: BLOCK_PERIOD },
      { feature: 'tree', chance: .38, edgeChance: .29, minSize: 50, maxSize: 76 },
      { feature: 'shrub', chance: .14, edgeChance: .22, minSize: 18, maxSize: 30 },
    ],
  },
  'city-industrial': {
    short: 'Docks', full: 'Industrial & Harbor', guidance: 'Add factories and silos', thumbnail: 'freight-block',
    trackDecorations: ['chevrons', 'cones', 'patches'], terrain: TERRAIN_MATERIAL_REFERENCES.cityscape,
    rules: [
      { feature: 'freight-block', chance: 1, minSize: 114, maxSize: 120, gridPeriod: BLOCK_PERIOD },
      { feature: 'shrub', chance: .045, edgeChance: .09, minSize: 18, maxSize: 30 },
    ],
  },
  'city-park': {
    short: 'Park', full: 'Urban Park', guidance: 'Place benches and trees', thumbnail: 'city-bench',
    trackDecorations: ['crosswalk', 'bus-stop', 'curbs'], terrain: TERRAIN_MATERIAL_REFERENCES.cityscape,
    rules: [
      { feature: 'tree', chance: .72, edgeChance: .39, minSize: 74, maxSize: 106 },
      { feature: 'city-bench', chance: .49, edgeChance: .69, minSize: 41, maxSize: 56 },
      { feature: 'shrub', chance: .44, edgeChance: .61, minSize: 28, maxSize: 38 },
      { feature: 'flowers', chance: .23, minSize: 24, maxSize: 35 },
    ],
  },
  spectators: {
    short: 'Fans', full: 'Race Festival', guidance: 'Gather fans beside the road', thumbnail: 'crowd',
    trackDecorations: ['arrows', 'cones', 'curbs'], terrain: TERRAIN_MATERIAL_REFERENCES.cityscape,
    rules: [CROWD_RULE, { feature: 'city-festival', chance: .38, minSize: 38, maxSize: 52 }],
  },
} as const satisfies Record<(typeof CITY_ZONE_KINDS)[number], ZoneDefinition<'cityscape'>>
