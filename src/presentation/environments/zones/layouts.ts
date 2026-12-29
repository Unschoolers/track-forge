import { MARINA } from '../marinaLayout'
import type { ZoneFeature } from '../zoneItem'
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
const BUILDING: FeatureLayout = { spacing: .49, surface: 'land', surfaceReach: .64, rotation: 0, priority: 4, gridAligned: true }
// Use the circumscribed circle for the neighbor lookup, then test the
// rotated square before rejecting a neighboring Desert lot.
const DESERT_LOT = { ...BUILDING, spacing: Math.SQRT1_2, squareLot: true }
export const FEATURE_LAYOUTS: Readonly<Record<ZoneFeature, FeatureLayout>> = {
  casino: DESERT_LOT,
  roadhouse: DESERT_LOT,
  frontier: DESERT_LOT,
  hangar: DESERT_LOT,
  paddock: { ...DESERT_LOT, priority: 1 },
  mesa: { spacing: .37, surface: 'land', surfaceReach: .47, rotation: FULL_ROTATION_RANGE, priority: 3 },
  palm: { spacing: .29, surface: 'land', surfaceReach: .17, rotation: FULL_ROTATION_RANGE, priority: 2 },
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
