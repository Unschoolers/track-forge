import type { DESERT_ZONE_KINDS } from '@/domain/track/sceneryZones'
import { CROWD_RULE, type ZoneDefinition, type ZoneRule } from '../zones/types'
import { TERRAIN_MATERIAL_REFERENCES } from '../terrainMaterialReferences'

const FRONTIER_CHANCE = .95
const ADDRESS = 4
const WIDE_ADDRESS = 6
// A 48-pixel parked compact in a 256-pixel lot is ~32 world units long
// at these frontages, just under the 37-unit race car. Keep a smaller
// footprint for narrow brush strokes and tight corners.
function roadside(feature: 'roadhouse' | 'frontier' | 'hangar', chance = 1): ZoneRule[] {
  return [
    { feature, chance, minSize: 166, maxSize: 177, gridPeriod: WIDE_ADDRESS, wideFrontage: true },
    { feature, chance, minSize: 111, maxSize: 119, gridPeriod: ADDRESS },
  ]
}
const SAGE = { feature: 'shrub', chance: .12, edgeChance: .18, minSize: 16, maxSize: 28 } as const
const ROCKS = { feature: 'stones', chance: .17, minSize: 16, maxSize: 30 } as const

export const DESERT_ZONES = {
  'desert-canyon': {
    short: 'Canyon', full: 'Red Canyon', guidance: 'Place mesas on dry land', thumbnail: 'mesa',
    trackDecorations: ['chevrons', 'cones-left', 'cones-right'], terrain: TERRAIN_MATERIAL_REFERENCES.desert,
    rules: [
      { feature: 'mesa', chance: .62, edgeChance: .34, minSize: 82, maxSize: 136, spacing: .335 },
      ROCKS, SAGE,
    ],
  },
  'desert-oasis': {
    short: 'Oasis', full: 'Oasis', guidance: 'Add palms and reeds', thumbnail: 'palm',
    trackDecorations: ['arrows', 'cones-left', 'cones-right'], terrain: TERRAIN_MATERIAL_REFERENCES.desert,
    rules: [
      { feature: 'palm', chance: .65, edgeChance: .42, minSize: 58, maxSize: 94 },
      { feature: 'reeds', chance: .87, minSize: 28, maxSize: 49 },
      { feature: 'flowers', chance: .34, minSize: 18, maxSize: 34 },
      { ...SAGE, chance: .38, maxSize: 38 },
    ],
  },
  'desert-route': {
    short: 'Rt 66', full: 'Route 66', guidance: 'Add diners and gas stations', thumbnail: 'roadhouse',
    trackDecorations: ['crosswalk', 'highway', 'patches'], terrain: TERRAIN_MATERIAL_REFERENCES.desert,
    rules: [
      ...roadside('roadhouse'),
      SAGE, ROCKS,
    ],
  },
  'desert-ghost': {
    short: 'Ghost', full: 'Ghost Town', guidance: 'Place saloons and water towers', thumbnail: 'frontier',
    trackDecorations: ['arrows', 'cones', 'patches'], terrain: TERRAIN_MATERIAL_REFERENCES.desert,
    rules: [
      ...roadside('frontier', FRONTIER_CHANCE),
      ROCKS, SAGE,
    ],
  },
  'desert-strip': {
    short: 'Strip', full: 'Casino Strip', guidance: 'Line the road with resorts', thumbnail: 'casino', thumbnailVariant: 1,
    trackDecorations: ['crosswalk', 'parking', 'intersection'], terrain: TERRAIN_MATERIAL_REFERENCES.desert,
    rules: [
      { feature: 'casino', chance: 1, minSize: 172, maxSize: 178, gridPeriod: WIDE_ADDRESS, wideFrontage: true },
      // Tighter bends and narrow strokes still have room for a smaller property.
      { feature: 'casino', chance: 1, minSize: 118, maxSize: 120, gridPeriod: ADDRESS },
      { feature: 'palm', chance: .47, edgeChance: .48, minSize: 38, maxSize: 56 },
    ],
  },
  'desert-area': {
    short: 'Area 51', full: 'Area 51', guidance: 'Add hangars and landing pads', thumbnail: 'hangar', thumbnailVariant: 6,
    trackDecorations: ['highway', 'chevrons', 'cones-left', 'cones-right'], terrain: TERRAIN_MATERIAL_REFERENCES.desert,
    rules: [
      ...roadside('hangar'),
      ROCKS,
    ],
  },
  spectators: {
    short: 'Rally', full: 'Rally Camp', guidance: 'Place pit crews and fans', thumbnail: 'crowd',
    trackDecorations: ['arrows', 'cones', 'curbs'], terrain: TERRAIN_MATERIAL_REFERENCES.desert,
    rules: [
      { ...CROWD_RULE, minSize: 36, maxSize: 46, spacing: .85 },
      { feature: 'paddock', chance: .31, minSize: 123, maxSize: 153 },
    ],
  },
} as const satisfies Record<(typeof DESERT_ZONE_KINDS)[number], ZoneDefinition<'desert'>>
