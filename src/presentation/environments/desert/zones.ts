import type { DESERT_ZONE_KINDS } from '@/domain/track/sceneryZones'
import { CROWD_RULE, type ZoneDefinition } from '../zones/types'
import { TERRAIN_MATERIAL_REFERENCES } from '../terrainMaterialReferences'

const ADDRESS = 4
const SAGE = { feature: 'shrub', chance: .12, edgeChance: .18, minSize: 16, maxSize: 28 } as const
const ROCKS = { feature: 'stones', chance: .17, minSize: 16, maxSize: 30 } as const

export const DESERT_ZONES = {
  'desert-canyon': {
    short: 'Canyon', full: 'Red Canyon', guidance: 'Paint sandstone ridges on land', thumbnail: 'mesa',
    trackDecorations: ['chevrons', 'cones-left', 'cones-right'], terrain: TERRAIN_MATERIAL_REFERENCES.desert,
    rules: [
      { feature: 'mesa', chance: .62, edgeChance: .34, minSize: 66, maxSize: 120 },
      ROCKS, SAGE,
    ],
  },
  'desert-oasis': {
    short: 'Oasis', full: 'Oasis', guidance: 'Paint palms near water or on land', thumbnail: 'palm',
    trackDecorations: ['arrows', 'cones-left', 'cones-right'], terrain: TERRAIN_MATERIAL_REFERENCES.desert,
    rules: [
      { feature: 'palm', chance: .65, edgeChance: .42, minSize: 49, maxSize: 85 },
      { feature: 'reeds', chance: .87, minSize: 28, maxSize: 49 },
      { feature: 'flowers', chance: .34, minSize: 18, maxSize: 34 },
      { ...SAGE, chance: .38, maxSize: 38 },
    ],
  },
  'desert-route': {
    short: 'Rt 66', full: 'Route 66', guidance: 'Paint roadside diners and gas stations', thumbnail: 'roadhouse',
    trackDecorations: ['crosswalk', 'highway', 'patches'], terrain: TERRAIN_MATERIAL_REFERENCES.desert,
    rules: [
      { feature: 'roadhouse', chance: 1, minSize: 110, maxSize: 119, gridPeriod: ADDRESS },
      SAGE, ROCKS,
    ],
  },
  'desert-ghost': {
    short: 'Ghost', full: 'Ghost Town', guidance: 'Paint weathered frontier buildings', thumbnail: 'frontier',
    trackDecorations: ['arrows', 'cones', 'patches'], terrain: TERRAIN_MATERIAL_REFERENCES.desert,
    rules: [
      { feature: 'frontier', chance: .87, minSize: 97, maxSize: 116, gridPeriod: ADDRESS },
      ROCKS, SAGE,
    ],
  },
  'desert-strip': {
    short: 'Strip', full: 'Casino Strip', guidance: 'Paint both sides of the boulevard', thumbnail: 'casino', thumbnailVariant: 1,
    trackDecorations: ['crosswalk', 'parking', 'intersection'], terrain: TERRAIN_MATERIAL_REFERENCES.desert,
    rules: [
      { feature: 'casino', chance: 1, minSize: 172, maxSize: 178, gridPeriod: 6, wideFrontage: true },
      // Tighter bends and narrow strokes still have room for a smaller property.
      { feature: 'casino', chance: 1, minSize: 118, maxSize: 120, gridPeriod: ADDRESS },
      { feature: 'palm', chance: .47, edgeChance: .48, minSize: 38, maxSize: 56 },
    ],
  },
  'desert-area': {
    short: 'Area 51', full: 'Area 51', guidance: 'Paint hangars and landing pads', thumbnail: 'hangar', thumbnailVariant: 6,
    trackDecorations: ['highway', 'chevrons', 'cones-left', 'cones-right'], terrain: TERRAIN_MATERIAL_REFERENCES.desert,
    rules: [
      { feature: 'hangar', chance: 1, minSize: 114, maxSize: 120, gridPeriod: ADDRESS },
      ROCKS,
    ],
  },
  spectators: {
    short: 'Rally', full: 'Rally Camp', guidance: 'Paint a pit crew and fans beside the road', thumbnail: 'crowd',
    trackDecorations: ['arrows', 'cones', 'curbs'], terrain: TERRAIN_MATERIAL_REFERENCES.desert,
    rules: [CROWD_RULE, { feature: 'paddock', chance: .31, minSize: 84, maxSize: 98 }],
  },
} as const satisfies Record<(typeof DESERT_ZONE_KINDS)[number], ZoneDefinition<'desert'>>
