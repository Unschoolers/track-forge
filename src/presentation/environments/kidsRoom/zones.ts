import type { KIDS_ZONE_KINDS } from '@/domain/track/sceneryZones'
import type { ZoneDefinition, ZoneRule } from '../zones/types'
import { TERRAIN_MATERIAL_REFERENCES } from '../terrainMaterialReferences'
import type { RoomLandmark } from './landmarks'

// Place large builds along the outside of a bend. Smaller builds fit the
// tighter inside line and narrow strokes. Off the road, use the room grid.
const COMPACT = { minSize: 115, maxSize: 120, gridPeriod: 4 }
const LARGE = { minSize: 166, maxSize: 178, gridPeriod: 6, wideFrontage: true }

function buildings(feature: RoomLandmark): readonly ZoneRule[] {
  return [{ feature, ...LARGE, chance: 1 }, { feature, ...COMPACT, chance: 1 }]
}

// Frame 2 is a locomotive. Keep alphabet blocks in the construction area.
const ANIMALS = 3
const LETTERS = [0, 1, ANIMALS] as const

export const KIDS_ROOM_ZONES = {
  'kids-laundry': {
    short: 'Wash', full: 'Laundry Room', guidance: 'Line the tiled wash aisle with machines and baskets', thumbnail: 'wash-station',
    trackDecorations: ['chevrons', 'cones-left', 'cones-right'], terrain: TERRAIN_MATERIAL_REFERENCES['kids-room'],
    rules: [
      ...buildings('wash-station'),
      { feature: 'kids-sock', chance: .25, minSize: 65, maxSize: 102 },
      { feature: 'kids-yarn', chance: .23, minSize: 32, maxSize: 50 },
    ],
  },
  'kids-cozy': {
    short: 'Fort', full: 'Pillow Fort', guidance: 'Build blanket tents along a string of lights', thumbnail: 'blanket-fort',
    trackDecorations: ['crosswalk', 'cones-left', 'cones-right'], terrain: TERRAIN_MATERIAL_REFERENCES['kids-room'],
    rules: [
      ...buildings('blanket-fort'),
      { feature: 'kids-teddy', chance: .18, minSize: 56, maxSize: 86 },
      { feature: 'kids-yarn', chance: .16, minSize: 26, maxSize: 44 },
      { feature: 'kids-pillow', chance: .35, minSize: 60, maxSize: 94, spacing: .46 },
    ],
  },
  'kids-bricks': {
    short: 'City', full: 'Brick City', guidance: 'Raise a skyline along a studded boulevard', thumbnail: 'brick-tower',
    trackDecorations: ['arrows', 'chevrons', 'curbs'], terrain: TERRAIN_MATERIAL_REFERENCES['kids-room'],
    rules: [
      ...buildings('brick-tower'),
      { feature: 'kids-bricks', chance: .25, minSize: 62, maxSize: 110 },
      { feature: 'kids-blocks', chance: .24, minSize: 35, maxSize: 60, variants: LETTERS },
    ],
  },
  'kids-crafts': {
    short: 'Desk', full: 'Art Desk', guidance: 'Follow the ruler past sketchbooks and watercolors', thumbnail: 'art-pad',
    trackDecorations: ['crosswalk', 'arrows', 'chevrons'], terrain: TERRAIN_MATERIAL_REFERENCES['kids-room'],
    rules: [
      ...buildings('art-pad'),
      { feature: 'kids-crayons', chance: .33, minSize: 42, maxSize: 75 },
      { feature: 'kids-book', chance: .12, minSize: 53, maxSize: 82 },
    ],
  },
  'kids-toys': {
    short: 'Rail', full: 'Toy Railway', guidance: 'Lay rails and stations beside the track', thumbnail: 'toy-depot',
    trackDecorations: ['chevrons', 'cones', 'curbs'], terrain: TERRAIN_MATERIAL_REFERENCES['kids-room'],
    rules: [
      ...buildings('toy-depot'),
      { feature: 'kids-dinosaur', chance: .09, minSize: 52, maxSize: 83 },
      { feature: 'kids-top', chance: .14, minSize: 25, maxSize: 49 },
      { feature: 'kids-blocks', chance: .19, minSize: 32, maxSize: 57, variants: LETTERS },
    ],
  },
  'kids-bedtime': {
    short: 'Bed', full: 'Under the Bed', guidance: 'Duck into the shadows beneath the bed frame', thumbnail: 'bed-frame',
    trackDecorations: ['arrows', 'cones-left', 'cones-right'], terrain: TERRAIN_MATERIAL_REFERENCES['kids-room'],
    rules: [
      ...buildings('bed-frame'),
      { feature: 'kids-pillow', chance: .14, minSize: 69, maxSize: 102 },
      { feature: 'kids-book', chance: .14, minSize: 38, maxSize: 62 },
      { feature: 'kids-teddy', chance: .10, minSize: 46, maxSize: 70 },
    ],
  },
  spectators: {
    short: 'Fans', full: 'Toy Grandstand', guidance: 'Seat toy fans by the checkered barriers', thumbnail: 'toy-stand',
    trackDecorations: ['crosswalk', 'cones', 'curbs'], terrain: TERRAIN_MATERIAL_REFERENCES['kids-room'],
    rules: [
      { feature: 'toy-stand', ...COMPACT, chance: .76 },
      { feature: 'kids-teddy', chance: .72, minSize: 44, maxSize: 67 },
      { feature: 'kids-dinosaur', chance: .40, minSize: 37, maxSize: 61 },
    ],
  },
} as const satisfies Record<(typeof KIDS_ZONE_KINDS)[number], ZoneDefinition<'kids-room'>>
