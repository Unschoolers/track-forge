import type { ZoneCell, ZONE_KINDS } from '@/domain/track/sceneryZones'
import { HABITAT_RULES, meadowHabitat, pastureDensity } from '../meadowHabitat'
import { CROWD_RULE, type ZoneDefinition } from '../zones/types'
import { TERRAIN_MATERIAL_REFERENCES } from '../terrainMaterialReferences'

const LOT = { chance: 1, minSize: 113, maxSize: 120, gridPeriod: 4 }
const PLANTING = [
  { feature: 'birch', chance: .18, edgeChance: .31, minSize: 47, maxSize: 69 },
  { feature: 'hedgerow', chance: .41, minSize: 21, maxSize: 38 },
] as const
const COTTAGES = [{ ...LOT, feature: 'cottage' }, ...PLANTING] as const
const SQUARE = [{ ...LOT, feature: 'market' }, ...PLANTING] as const
const MARKET = { interval: 6, pitch: 3, offset: 2 }
const FARMSTEAD = { feature: 'farmstead', chance: 1, minSize: 140, maxSize: 148 } as const

// A market replaces a house on the same street grid. The cross-street offset
// separates nearby squares even in the second row and on signed coordinates.
function townLots({ x, y, seed }: ZoneCell) {
  const block = Math.floor(x / MARKET.pitch) + MARKET.offset * Math.floor(y / MARKET.pitch)
  return (block + seed) % MARKET.interval === 0 ? SQUARE : COTTAGES
}

export const MEADOW_ZONES = {
  forest: {
    short: 'Forest', full: 'Forest', guidance: 'Plant trees on land', thumbnail: 'tree', thumbnailVariant: 1,
    trackDecorations: ['arrows', 'cones-left', 'cones-right'], terrain: TERRAIN_MATERIAL_REFERENCES.grass,
    rules: HABITAT_RULES.forest, select: meadowHabitat,
  },
  'dark-forest': {
    short: 'Dark', full: 'Dark Forest', guidance: 'Group pines on land', thumbnail: 'pine',
    trackDecorations: ['chevrons', 'cones-left', 'cones-right'], terrain: TERRAIN_MATERIAL_REFERENCES.grass,
    rules: HABITAT_RULES['dark-forest'], select: meadowHabitat,
  },
  rocky: {
    short: 'Rocks', full: 'Rocky Wilderness', guidance: 'Place boulders on land', thumbnail: 'outcrop',
    trackDecorations: ['chevrons', 'cones', 'curbs'], terrain: TERRAIN_MATERIAL_REFERENCES.grass,
    rules: HABITAT_RULES.rocky, select: meadowHabitat,
  },
  wetlands: {
    short: 'Marsh', full: 'Wetlands', guidance: 'Add reeds along water', thumbnail: 'lilies',
    trackDecorations: ['chevrons', 'cones-left', 'cones-right'], terrain: TERRAIN_MATERIAL_REFERENCES.grass,
    rules: [
      { feature: 'reeds', chance: 0.94, minSize: 32, maxSize: 56 },
      { feature: 'lilies', chance: 0.63, minSize: 24, maxSize: 42 },
    ],
  },
  pasture: {
    short: 'Pasture', full: 'Pasture', guidance: 'Paint wide fields for barns and cattle', thumbnail: 'farmstead',
    trackDecorations: ['arrows', 'cones-left', 'cones-right'], terrain: TERRAIN_MATERIAL_REFERENCES.grass,
    densityWeight: pastureDensity,
    rules: [
      { feature: 'cow', chance: .42, edgeChance: .15, minSize: 27, maxSize: 34 },
      { feature: 'hay-bale', chance: .10, edgeChance: .23, minSize: 24, maxSize: 32 },
      FARMSTEAD,
      { feature: 'hedgerow', chance: .08, edgeChance: .36, minSize: 24, maxSize: 42 },
    ],
  },
  orchard: {
    short: 'Orchard', full: 'Orchard', guidance: 'Plant staggered fruit rows', thumbnail: 'fruit-tree',
    trackDecorations: ['chevrons', 'arrows', 'curbs'], terrain: TERRAIN_MATERIAL_REFERENCES.grass,
    rules: [
      { feature: 'fruit-tree', chance: .94, minSize: 56, maxSize: 68, gridPeriod: 2 },
      { feature: 'hedgerow', chance: .16, edgeChance: .52, minSize: 21, maxSize: 34 },
    ],
  },
  'small-town': {
    short: 'Town', full: 'Small Town', guidance: 'Line roads with homes and markets', thumbnail: 'cottage',
    trackDecorations: ['crosswalk', 'parking', 'curbs'], terrain: TERRAIN_MATERIAL_REFERENCES.grass,
    rules: [SQUARE[0], ...COTTAGES], select: townLots,
  },
  spectators: {
    short: 'Fans', full: 'Spectators', guidance: 'Gather fans beside the road', thumbnail: 'crowd',
    trackDecorations: ['crosswalk', 'arrows', 'curbs'], terrain: TERRAIN_MATERIAL_REFERENCES.grass,
    rules: [CROWD_RULE],
  },
} as const satisfies Record<(typeof ZONE_KINDS)[number], ZoneDefinition<'grass'>>

export const PASTURE_FARMSTEAD = { rule: FARMSTEAD, index: MEADOW_ZONES.pasture.rules.indexOf(FARMSTEAD) }
