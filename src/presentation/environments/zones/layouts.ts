import { MARINA } from '../marinaLayout'
import type { KidsZoneFeature, ZoneFeature } from '../zoneItem'
import type { ZoneSurface } from '../zonePlacementConstraints'

interface FeatureLayout {
  readonly spacing: number
  readonly surface: ZoneSurface
  readonly surfaceReach: number
  readonly rotation: number
  readonly priority: number
  readonly gridAligned?: boolean
  readonly squareLot?: boolean
}

const FULL_ROTATION_RANGE = Math.PI

// Spacing represents the occupied ground footprint. Canopies and low plants can
// interleave without putting trunks, roots or rock bases on the same point.
const TOY_FOOTPRINTS = {
  'kids-blocks': { spacing: .44, surface: 'land', surfaceReach: .47, rotation: 1.16, priority: 1 },
  'kids-teddy': { spacing: .49, surface: 'land', surfaceReach: .49, rotation: 1.22, priority: 2 },
  'kids-crayons': { spacing: .47, surface: 'land', surfaceReach: .51, rotation: FULL_ROTATION_RANGE, priority: 1 },
  'kids-book': { spacing: .55, surface: 'land', surfaceReach: .53, rotation: FULL_ROTATION_RANGE, priority: 1 },
  'kids-dinosaur': { spacing: .50, surface: 'land', surfaceReach: .51, rotation: 2.16, priority: 2 },
  'kids-top': { spacing: .48, surface: 'land', surfaceReach: .46, rotation: FULL_ROTATION_RANGE, priority: 0 },
  'kids-sock': { spacing: .39, surface: 'land', surfaceReach: .52, rotation: FULL_ROTATION_RANGE, priority: 2 },
  'kids-bricks': { spacing: .55, surface: 'land', surfaceReach: .51, rotation: FULL_ROTATION_RANGE, priority: 2 },
  'kids-yarn': { spacing: .36, surface: 'land', surfaceReach: .45, rotation: FULL_ROTATION_RANGE, priority: 0 },
  'kids-pillow': { spacing: .40, surface: 'land', surfaceReach: .50, rotation: FULL_ROTATION_RANGE, priority: 2 },
} as const satisfies Record<KidsZoneFeature, FeatureLayout>

export function isKidsZoneFeature(feature: ZoneFeature): feature is KidsZoneFeature {
  return Object.hasOwn(TOY_FOOTPRINTS, feature)
}

const BUILDING: FeatureLayout = { spacing: .49, surface: 'land', surfaceReach: .64, rotation: 0, priority: 4, gridAligned: true }
// Use the circumscribed circle for the neighbor lookup, then test the
// rotated square before rejecting a neighboring lot.
const SQUARE_LOT = { ...BUILDING, spacing: Math.SQRT1_2, squareLot: true }
export const FEATURE_LAYOUTS: Readonly<Record<ZoneFeature, FeatureLayout>> = {
  'wash-station': SQUARE_LOT, 'blanket-fort': SQUARE_LOT, 'brick-tower': SQUARE_LOT,
  'art-pad': SQUARE_LOT, 'toy-depot': SQUARE_LOT, 'bed-frame': SQUARE_LOT, 'toy-stand': SQUARE_LOT,
  casino: SQUARE_LOT,
  roadhouse: SQUARE_LOT,
  frontier: SQUARE_LOT,
  hangar: SQUARE_LOT,
  paddock: { ...SQUARE_LOT, priority: 2 },
  cow: { spacing: .57, surface: 'land', surfaceReach: .52, rotation: FULL_ROTATION_RANGE, priority: 2 },
  'hay-bale': { spacing: .53, surface: 'land', surfaceReach: .52, rotation: .52, priority: 1 },
  'fruit-tree': { spacing: .41, surface: 'land', surfaceReach: .29, rotation: 0, priority: 2 },
  cottage: { ...BUILDING, spacing: .47 },
  market: { ...BUILDING, spacing: .47 },
  farmstead: { spacing: .57, surface: 'land', surfaceReach: .66, rotation: .32, priority: 4 },
  hedgerow: { spacing: .29, surface: 'land', surfaceReach: .21, rotation: FULL_ROTATION_RANGE, priority: 0 },
  mesa: { spacing: .37, surface: 'land', surfaceReach: .47, rotation: FULL_ROTATION_RANGE, priority: 3 },
  palm: { spacing: .29, surface: 'land', surfaceReach: .17, rotation: FULL_ROTATION_RANGE, priority: 2 },
  ...TOY_FOOTPRINTS,
  pine: { spacing: .17, surface: 'land', surfaceReach: .13, rotation: .28, priority: 2 },
  birch: { spacing: .21, surface: 'land', surfaceReach: .13, rotation: .28, priority: 2 },
  outcrop: { spacing: .16, surface: 'land', surfaceReach: .46, rotation: .12, priority: 3 },
  tree: { spacing: 0.24, surface: 'land', surfaceReach: 0.13, rotation: 0.28, priority: 2 },
  shrub: { spacing: 0.24, surface: 'land', surfaceReach: 0.29, rotation: 0.52, priority: 1 },
  flowers: { spacing: 0.18, surface: 'land', surfaceReach: 0.30, rotation: 0.7, priority: 0 },
  log: { spacing: 0.23, surface: 'land', surfaceReach: 0.37, rotation: FULL_ROTATION_RANGE, priority: 1 },
  boulder: { spacing: 0.36, surface: 'land', surfaceReach: 0.38, rotation: FULL_ROTATION_RANGE, priority: 2 },
  stones: { spacing: 0.22, surface: 'land', surfaceReach: 0.34, rotation: FULL_ROTATION_RANGE, priority: 0 },
  reeds: { spacing: 0.32, surface: 'shore', surfaceReach: 0, rotation: 0.66, priority: 1 },
  lilies: { spacing: 0.34, surface: 'water', surfaceReach: 0.50, rotation: FULL_ROTATION_RANGE, priority: 1 },
  crowd: { spacing: 0.53, surface: 'land', surfaceReach: 0.58, rotation: 0, priority: 2 },
  'old-town-block': BUILDING,
  'downtown-block': BUILDING,
  'freight-block': BUILDING,
  'city-marina': { spacing: MARINA.spacing / MARINA.size, surface: 'shore', surfaceReach: 0, rotation: 0, priority: MARINA.priority },
  'city-bench': { spacing: .39, surface: 'land', surfaceReach: .44, rotation: 0, priority: 1, gridAligned: true },
  'city-festival': { spacing: .41, surface: 'land', surfaceReach: .48, rotation: 0, priority: 0, gridAligned: true },
}
