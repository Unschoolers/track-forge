import { asTrackId, type Track } from '@/domain/model'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'

const id = asTrackId('shop-test-circuit-v1')

// Long straight across the bottom, a braking approach and linked bends on the return.
const controls = [
  [-720, 300], [0, 300], [700, 300], [1010, 215], [1130, -35],
  [980, -300], [570, -470], [270, -420], [5, -610], [-370, -670],
  [-740, -505], [-970, -280], [-1030, -10], [-940, 200], [-720, 300],
] as const

/** Bundled independently of the actual track library and of published event courses. */
export const SHOP_TRIAL_TRACK: Track = {
  id,
  name: 'Garage Test Circuit',
  version: 8,
  createdAt: 0,
  updatedAt: 0,
  raceRevision: 1,
  origin: 'seeded',
  routeKind: 'circuit',
  lighting: 'day',
  points: controls.map(([x, y], index) => ({ id: `${id}-${index}`, x, y, surface: 'street', curve: 'smooth', tension: 0.5 })),
  start: { ratio: 0.06, reversed: false },
  recoveryCheckpoints: [0.27, 0.53, 0.76],
  trees: [],
  terrain: EMPTY_TERRAIN,
}
