import type { ZONE_KINDS } from '@/domain/track/sceneryZones'
import { HABITAT_RULES, meadowHabitat } from '../meadowHabitat'
import { CROWD_RULE, type ZoneDefinition } from '../zones/types'

export const MEADOW_ZONES = {
  forest: {
    short: 'Forest', full: 'Forest', guidance: 'Plant trees on land', thumbnail: 'tree', thumbnailVariant: 1,
    rules: HABITAT_RULES.forest, select: meadowHabitat,
  },
  'dark-forest': {
    short: 'Dark', full: 'Dark Forest', guidance: 'Group pines on land', thumbnail: 'pine',
    rules: HABITAT_RULES['dark-forest'], select: meadowHabitat,
  },
  rocky: {
    short: 'Rocks', full: 'Rocky Wilderness', guidance: 'Place boulders on land', thumbnail: 'outcrop',
    rules: HABITAT_RULES.rocky, select: meadowHabitat,
  },
  wetlands: {
    short: 'Marsh', full: 'Wetlands', guidance: 'Add reeds along water', thumbnail: 'lilies',
    rules: [
      { feature: 'reeds', chance: 0.94, minSize: 32, maxSize: 56 },
      { feature: 'lilies', chance: 0.63, minSize: 24, maxSize: 42 },
    ],
  },
  spectators: {
    short: 'Fans', full: 'Spectators', guidance: 'Gather fans beside the road', thumbnail: 'crowd',
    rules: [CROWD_RULE],
  },
} as const satisfies Record<(typeof ZONE_KINDS)[number], ZoneDefinition>
