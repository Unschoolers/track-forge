import { CAR_IDS, type CarId } from '../carId.js'

export const DRIFT_ATTRIBUTES = ['steering', 'rearGrip', 'power', 'braking'] as const
export type DriftAttribute = typeof DRIFT_ATTRIBUTES[number]
export type DriftBuild = Readonly<Record<DriftAttribute, number>>

export const DRIFT_BUDGET = 20
export const DRIFT_MIN = 1
export const DRIFT_MAX = 10
export const DRIFT_DEFAULT = 5

export function createDriftBuild(value: unknown): DriftBuild {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Drift build must be an object')
  }
  const entries = value as Record<string, unknown>
  if (Object.keys(entries).length !== DRIFT_ATTRIBUTES.length ||
      !DRIFT_ATTRIBUTES.every(attribute => Object.hasOwn(entries, attribute))) {
    throw new TypeError('Drift build requires exactly four attributes')
  }
  const valid = (attribute: DriftAttribute): number => {
    const points = entries[attribute]
    if (typeof points !== 'number' || !Number.isInteger(points) || points < DRIFT_MIN || points > DRIFT_MAX) {
      throw new RangeError(`Invalid points for ${attribute}`)
    }
    return points
  }
  const build = {
    steering: valid('steering'),
    rearGrip: valid('rearGrip'),
    power: valid('power'),
    braking: valid('braking'),
  }
  if (DRIFT_ATTRIBUTES.reduce((sum, attribute) => sum + build[attribute], 0) > DRIFT_BUDGET) {
    throw new RangeError(`Drift build must not exceed ${DRIFT_BUDGET} points`)
  }
  return Object.freeze(build)
}

const defaultBuild = createDriftBuild({ steering: DRIFT_DEFAULT, rearGrip: DRIFT_DEFAULT, power: DRIFT_DEFAULT, braking: DRIFT_DEFAULT })

export const DEFAULT_DRIFT_BUILD: DriftBuild = defaultBuild
export const DEFAULT_DRIFT_BUILDS: DriftBuilds = Object.freeze({
  blue: defaultBuild,
  red: defaultBuild,
  green: defaultBuild,
  yellow: defaultBuild,
})

export type DriftBuilds = Readonly<Record<CarId, DriftBuild>>

export function createDriftBuilds(value: unknown): DriftBuilds {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TypeError('Invalid drift builds')
  const record = value as Record<string, unknown>
  if (Object.keys(record).length !== CAR_IDS.length || !CAR_IDS.every(car => Object.hasOwn(record, car))) {
    throw new TypeError('Drift builds require one build per car')
  }
  return Object.freeze({
    blue: createDriftBuild(record.blue),
    red: createDriftBuild(record.red),
    green: createDriftBuild(record.green),
    yellow: createDriftBuild(record.yellow),
  })
}
