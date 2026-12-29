import type { KIDS_ZONE_KINDS, ZoneCell } from '@/domain/track/sceneryZones'
import { createGroundTileRandom } from '../groundTexture'
import type { ZoneDefinition } from '../zones/types'
import { TERRAIN_MATERIAL_REFERENCES } from '../terrainMaterialReferences'

const PILE_CELLS = 5
const PILE_CENTER = 2.5
const PILE_JITTER = 1.6
const PILE_EDGE = .4
const PILE_X_HASH = 73_856_093
const PILE_Y_HASH = 19_349_663

/** Loose props cluster around an offset point within each patch of carpet. */
function pileDensity({ x, y }: ZoneCell): number {
  const column = Math.floor(x / PILE_CELLS)
  const row = Math.floor(y / PILE_CELLS)
  const random = createGroundTileRandom(Math.imul(column, PILE_X_HASH), Math.imul(row, PILE_Y_HASH))
  const dx = x + .5 - column * PILE_CELLS - PILE_CENTER - (random() - .5) * PILE_JITTER
  const dy = y + .5 - row * PILE_CELLS - PILE_CENTER - (random() - .5) * PILE_JITTER
  return Math.max(PILE_EDGE, 1 - Math.hypot(dx, dy) / PILE_CELLS)
}

// The third manual alphabet-block frame is a locomotive. Scatter actual letter blocks.
const LETTER_BLOCK_VARIANTS = [0, 1, 3] as const

export const KIDS_ROOM_ZONES = {
  'kids-laundry': {
    short: 'Socks', full: 'Laundry Pile', guidance: 'Scatter giant socks and balls of yarn', thumbnail: 'kids-sock',
    trackDecorations: ['chevrons', 'cones-left', 'cones-right'], terrain: TERRAIN_MATERIAL_REFERENCES['kids-room'],
    densityWeight: pileDensity,
    rules: [
      { feature: 'kids-sock', chance: .58, minSize: 60, maxSize: 93 },
      { feature: 'kids-yarn', chance: .42, minSize: 32, maxSize: 56 },
      { feature: 'kids-sock', chance: .09, minSize: 98, maxSize: 141 },
    ],
  },
  'kids-cozy': {
    short: 'Cozy', full: 'Cozy Corner', guidance: 'Gather plush toys, pillows and yarn', thumbnail: 'kids-teddy',
    trackDecorations: ['crosswalk', 'cones-left', 'cones-right'], terrain: TERRAIN_MATERIAL_REFERENCES['kids-room'],
    densityWeight: pileDensity,
    rules: [
      { feature: 'kids-teddy', chance: .32, minSize: 59, maxSize: 86 },
      { feature: 'kids-yarn', chance: .40, minSize: 24, maxSize: 44 },
      { feature: 'kids-pillow', chance: .30, minSize: 47, maxSize: 72, spacing: .46 },
      { feature: 'kids-teddy', chance: .045, minSize: 102, maxSize: 128 },
    ],
  },
  'kids-bricks': {
    short: 'Blocks', full: 'Building Blocks', guidance: 'Stack colorful bricks and alphabet blocks', thumbnail: 'kids-bricks',
    trackDecorations: ['arrows', 'chevrons', 'curbs'], terrain: TERRAIN_MATERIAL_REFERENCES['kids-room'],
    densityWeight: pileDensity,
    rules: [
      { feature: 'kids-bricks', chance: .34, minSize: 53, maxSize: 82 },
      { feature: 'kids-blocks', chance: .42, minSize: 31, maxSize: 58, variants: LETTER_BLOCK_VARIANTS },
      { feature: 'kids-bricks', chance: .055, minSize: 100, maxSize: 129 },
    ],
  },
  'kids-crafts': {
    short: 'Crafts', full: 'Arts & Crafts', guidance: 'Scatter crayons and picture books', thumbnail: 'kids-crayons',
    trackDecorations: ['crosswalk', 'arrows', 'chevrons'], terrain: TERRAIN_MATERIAL_REFERENCES['kids-room'],
    densityWeight: pileDensity,
    rules: [
      { feature: 'kids-crayons', chance: .52, minSize: 37, maxSize: 60 },
      { feature: 'kids-book', chance: .28, minSize: 53, maxSize: 82 },
      { feature: 'kids-book', chance: .055, minSize: 95, maxSize: 116 },
    ],
  },
  'kids-toys': {
    short: 'Toys', full: 'Toy Box', guidance: 'Scatter dinosaurs, spinning tops and blocks', thumbnail: 'kids-dinosaur',
    trackDecorations: ['chevrons', 'cones', 'curbs'], terrain: TERRAIN_MATERIAL_REFERENCES['kids-room'],
    densityWeight: pileDensity,
    rules: [
      { feature: 'kids-dinosaur', chance: .29, minSize: 52, maxSize: 83 },
      { feature: 'kids-top', chance: .34, minSize: 25, maxSize: 49 },
      { feature: 'kids-blocks', chance: .19, minSize: 32, maxSize: 57, variants: LETTER_BLOCK_VARIANTS },
      { feature: 'kids-dinosaur', chance: .055, minSize: 96, maxSize: 133 },
    ],
  },
  'kids-bedtime': {
    short: 'Sleep', full: 'Bedtime', guidance: 'Gather pillows, storybooks and plush toys', thumbnail: 'kids-pillow',
    trackDecorations: ['arrows', 'cones-left', 'cones-right'], terrain: TERRAIN_MATERIAL_REFERENCES['kids-room'],
    densityWeight: pileDensity,
    rules: [
      { feature: 'kids-pillow', chance: .60, minSize: 48, maxSize: 72 },
      { feature: 'kids-book', chance: .48, minSize: 33, maxSize: 61, spacing: .42 },
      { feature: 'kids-teddy', chance: .27, minSize: 46, maxSize: 70, spacing: .43 },
      { feature: 'kids-pillow', chance: .075, minSize: 92, maxSize: 123 },
    ],
  },
  spectators: {
    short: 'Fans', full: 'Toy Spectators', guidance: 'Paint beside the track to seat toy spectators', thumbnail: 'kids-teddy',
    trackDecorations: ['crosswalk', 'cones', 'curbs'], terrain: TERRAIN_MATERIAL_REFERENCES['kids-room'],
    rules: [
      { feature: 'kids-teddy', chance: .72, minSize: 44, maxSize: 67 },
      { feature: 'kids-dinosaur', chance: .40, minSize: 37, maxSize: 61 },
    ],
  },
} as const satisfies Record<(typeof KIDS_ZONE_KINDS)[number], ZoneDefinition<'kids-room'>>
