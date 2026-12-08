import { CAR_IDS, type CarId } from '@/domain/model'

/** Player-only garage point budget. */
export const PLAYER_ATTRIBUTES = ['speed', 'acceleration', 'handling', 'braking', 'offroad'] as const
export type PlayerAttribute = typeof PLAYER_ATTRIBUTES[number]
export type PlayerStatAllocation = Readonly<Record<PlayerAttribute, number>>

export const LEGACY_PLAYER_STAT_BUDGET = 30
export const PLAYER_STAT_MIN = 1
export const PLAYER_STAT_MAX = 10
export const PLAYER_FACTORY_POINTS = 5
export const PLAYER_STAT_BUDGET = PLAYER_ATTRIBUTES.length * PLAYER_FACTORY_POINTS

/** Validate external values strictly: never silently normalize an overspent
 * or malformed allocation. Copy to prevent aliasing persisted/UI objects.
 */
export function createPlayerStatAllocation(value: unknown, budget = PLAYER_STAT_BUDGET): PlayerStatAllocation {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Player stat allocation must be an object')
  }
  const entries = value as Record<string, unknown>
  if (Object.keys(entries).length !== PLAYER_ATTRIBUTES.length ||
      !PLAYER_ATTRIBUTES.every(attribute => Object.hasOwn(entries, attribute))) {
    throw new TypeError('Player stat allocation requires exactly five attributes')
  }
  const valid = (attribute: PlayerAttribute): number => {
    const points = entries[attribute]
    if (typeof points !== 'number' || !Number.isInteger(points) ||
        points < PLAYER_STAT_MIN || points > PLAYER_STAT_MAX) {
      throw new RangeError(`Invalid points for ${attribute}`)
    }
    return points
  }
  const allocation = {
    speed: valid('speed'),
    acceleration: valid('acceleration'),
    handling: valid('handling'),
    braking: valid('braking'),
    offroad: valid('offroad'),
  }
  if (PLAYER_ATTRIBUTES.reduce((sum, attribute) => sum + allocation[attribute], 0) > budget) {
    throw new RangeError(`Player allocation must not exceed ${budget} points`)
  }
  return Object.freeze(allocation)
}

/** Exchange points atomically: every successful edit conserves the budget. */
export function transferPlayerStatPoint(
  allocation: PlayerStatAllocation,
  from: PlayerAttribute,
  to: PlayerAttribute,
): PlayerStatAllocation {
  const current = createPlayerStatAllocation(allocation)
  if (from === to) throw new RangeError('Choose different attributes')
  return createPlayerStatAllocation({ ...current, [from]: current[from] - 1, [to]: current[to] + 1 })
}

/** Historical factory anchors for garage-v1/v2 race snapshots. */
export const LEGACY_PLAYER_BUILDS = Object.freeze({
  blue: createPlayerStatAllocation({ speed: 6, acceleration: 6, handling: 6, braking: 6, offroad: 6 }, LEGACY_PLAYER_STAT_BUDGET),
  red: createPlayerStatAllocation({ speed: 9, acceleration: 8, handling: 4, braking: 7, offroad: 2 }, LEGACY_PLAYER_STAT_BUDGET),
  green: createPlayerStatAllocation({ speed: 5, acceleration: 5, handling: 9, braking: 5, offroad: 6 }, LEGACY_PLAYER_STAT_BUDGET),
  yellow: createPlayerStatAllocation({ speed: 4, acceleration: 5, handling: 6, braking: 6, offroad: 9 }, LEGACY_PLAYER_STAT_BUDGET),
})
const factory = createPlayerStatAllocation({ speed: PLAYER_FACTORY_POINTS, acceleration: PLAYER_FACTORY_POINTS,
  handling: PLAYER_FACTORY_POINTS, braking: PLAYER_FACTORY_POINTS, offroad: PLAYER_FACTORY_POINTS })
export const DEFAULT_PLAYER_BUILDS = Object.freeze({ blue: factory, red: factory, green: factory, yellow: factory })
export type PlayerBuilds = Readonly<Record<CarId, PlayerStatAllocation>>

export function createPlayerBuilds(value: unknown, budget = PLAYER_STAT_BUDGET): PlayerBuilds {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TypeError('Invalid garage builds')
  const record = value as Record<string, unknown>
  if (Object.keys(record).length !== CAR_IDS.length || !CAR_IDS.every(car => Object.hasOwn(record, car))) {
    throw new TypeError('Garage requires one allocation per car')
  }
  return Object.freeze({
    blue: createPlayerStatAllocation(record.blue, budget),
    red: createPlayerStatAllocation(record.red, budget),
    green: createPlayerStatAllocation(record.green, budget),
    yellow: createPlayerStatAllocation(record.yellow, budget),
  })
}

/** Untouched legacy cars reset to neutral; trim only above-neutral points from customized builds. */
export function migrateLegacyPlayerBuilds(value: unknown): PlayerBuilds {
  const builds = createPlayerBuilds(value, LEGACY_PLAYER_STAT_BUDGET)
  const migrate = (car: CarId): PlayerStatAllocation => {
    if (PLAYER_ATTRIBUTES.every(key => builds[car][key] === LEGACY_PLAYER_BUILDS[car][key])) return DEFAULT_PLAYER_BUILDS[car]
    const allocation = { ...builds[car] }
    let excess = PLAYER_ATTRIBUTES.reduce((sum, key) => sum + allocation[key], 0) - PLAYER_STAT_BUDGET
    while (excess > 0) {
      const highest = PLAYER_ATTRIBUTES.reduce((best, key) => allocation[key] > allocation[best] ? key : best)
      allocation[highest]--
      excess--
    }
    return createPlayerStatAllocation(allocation)
  }
  return Object.freeze({ blue: migrate('blue'), red: migrate('red'), green: migrate('green'), yellow: migrate('yellow') })
}
