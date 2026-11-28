/** Proposed garage budget, independent of physics calibration.
 * No allocation changes handling until a validated conversion is wired in.
 */
export const PLAYER_ATTRIBUTES = ['speed', 'acceleration', 'handling', 'braking', 'offroad'] as const
export type PlayerAttribute = typeof PLAYER_ATTRIBUTES[number]
export type PlayerStatAllocation = Readonly<Record<PlayerAttribute, number>>

export const PLAYER_STAT_BUDGET = 30
export const PLAYER_STAT_MIN = 1
export const PLAYER_STAT_MAX = 10

/** Validate external values strictly: never silently normalize an overspent
 * or malformed allocation. Copy to prevent aliasing persisted/UI objects.
 */
export function createPlayerStatAllocation(value: unknown): PlayerStatAllocation {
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
  if (PLAYER_ATTRIBUTES.reduce((sum, attribute) => sum + allocation[attribute], 0) !== PLAYER_STAT_BUDGET) {
    throw new RangeError(`Player allocation must total ${PLAYER_STAT_BUDGET} points`)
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
