import type { ZONE_KINDS } from '@/domain/track/sceneryZones'
import { HABITAT_RULES, meadowHabitat, pastureDensity } from '../meadowHabitat'
import { CROWD_RULE, type ZoneDefinition } from '../zones/types'

export const MEADOW_ZONES = {
  forest: {
    short: 'Forest', full: 'Forest', guidance: 'Paint on land', thumbnail: 'tree', thumbnailVariant: 1,
    rules: HABITAT_RULES.forest, select: meadowHabitat,
  },
  'dark-forest': {
    short: 'Dark', full: 'Dark Forest', guidance: 'Paint on land', thumbnail: 'pine',
    rules: HABITAT_RULES['dark-forest'], select: meadowHabitat,
  },
  rocky: {
    short: 'Rocks', full: 'Rocky Wilderness', guidance: 'Paint on land', thumbnail: 'outcrop',
    rules: HABITAT_RULES.rocky, select: meadowHabitat,
  },
  wetlands: {
    short: 'Marsh', full: 'Wetlands', guidance: 'Paint along water', thumbnail: 'lilies',
    rules: [
      { feature: 'reeds', chance: 0.94, minSize: 32, maxSize: 56 },
      { feature: 'lilies', chance: 0.63, minSize: 24, maxSize: 42 },
    ],
  },
  pasture: {
    short: 'Pasture', full: 'Pasture', guidance: 'Paint open grazing land', thumbnail: 'cow',
    densityWeight: pastureDensity,
    rules: [
      { feature: 'cow', chance: .42, edgeChance: .15, minSize: 27, maxSize: 34 },
      { feature: 'hay-bale', chance: .07, edgeChance: .21, minSize: 24, maxSize: 32 },
    ],
  },
  orchard: {
    short: 'Orchard', full: 'Orchard', guidance: 'Paint wide rows on land', thumbnail: 'fruit-tree',
    rules: [
      { feature: 'fruit-tree', chance: 1, minSize: 52, maxSize: 64, gridPeriod: 2 },
      { feature: 'flowers', chance: .12, edgeChance: .43, minSize: 17, maxSize: 29 },
    ],
  },
  'small-town': {
    short: 'Town', full: 'Small Town', guidance: 'Paint beside a road or across a field', thumbnail: 'cottage',
    rules: [
      { feature: 'cottage', chance: 1, minSize: 113, maxSize: 120, gridPeriod: 4 },
      { feature: 'birch', chance: .14, edgeChance: .28, minSize: 44, maxSize: 66 },
      { feature: 'flowers', chance: .28, minSize: 16, maxSize: 33 },
    ],
  },
  spectators: {
    short: 'Fans', full: 'Spectators', guidance: 'Paint beside a road', thumbnail: 'crowd',
    rules: [CROWD_RULE],
  },
} as const satisfies Record<(typeof ZONE_KINDS)[number], ZoneDefinition>
