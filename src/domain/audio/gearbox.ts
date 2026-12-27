import type { CarId } from '@/domain/model'

interface GearboxProfile {
  readonly gears: number
  readonly growth: number
  readonly idle: number
  readonly sweep: number
}

export interface GearboxTone {
  readonly gear: number
  readonly gearCount: number
  readonly revRatio: number
  readonly frequency: number
  readonly coastFrequency: number
  readonly load: number
  readonly shift: 'none' | 'up' | 'down'
}

const GEARBOX_PROFILES = {
  yellow: {
    gears: 5,
    growth: 1.08,
    idle: 54,
    sweep: 104,
  },
  blue: {
    gears: 6,
    growth: 1.065,
    idle: 58,
    sweep: 116,
  },
  green: {
    gears: 7,
    growth: 1.05,
    idle: 62,
    sweep: 124,
  },
  red: {
    gears: 8,
    growth: 1.04,
    idle: 68,
    sweep: 138,
  },
} as const satisfies Record<CarId, GearboxProfile>

const UPSHIFT_HYSTERESIS = 0.012
const DOWNSHIFT_HYSTERESIS = 0.018
const CORNER_DOWNSHIFT_THRESHOLD = 0.82
const CORNER_DOWNSHIFT_RELEASE = 0.68
const FIRST_GEAR_DROP = 0.28
const HIGH_GEAR_DROP = 0.14
const TOP_GEAR_ENTRY_REV_RATIO = 0.68
const TOP_GEAR_MAXIMUM_REV_RATIO = 0.78
const MIN_GEAR_SPAN = .000_001
const COAST_LOAD = .22
const KICKDOWN = { entryLimit: .94, releaseLimit: .98 }

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value))
}

function createGearboxBoundaries(car: CarId): readonly number[] {
  const profile = GEARBOX_PROFILES[car]
  const weights = Array.from(
    { length: profile.gears },
    (_, index) => profile.growth ** index,
  )
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  const boundaries = [0]
  let cumulative = 0
  for (const weight of weights) {
    cumulative += weight
    boundaries.push(cumulative / total)
  }
  boundaries[boundaries.length - 1] = 1
  return boundaries
}

const GEARBOX_BOUNDARIES: Record<CarId, readonly number[]> = {
  yellow: createGearboxBoundaries('yellow'),
  blue: createGearboxBoundaries('blue'),
  green: createGearboxBoundaries('green'),
  red: createGearboxBoundaries('red'),
}

export function gearboxBoundaries(car: CarId): readonly number[] {
  return GEARBOX_BOUNDARIES[car]
}

function naturalGear(
  boundaries: readonly number[],
  speedRatio: number,
): number {
  const gearCount = boundaries.length - 1
  const finalGear = gearCount - 1
  if (speedRatio >= 1) return finalGear
  const boundaryIndex = boundaries.findIndex(
    (boundary, index) => index > 0 && speedRatio < boundary,
  )
  return clamp(
    boundaryIndex < 0 ? finalGear : boundaryIndex - 1,
    0,
    finalGear,
  )
}

function calculateFrequency(
  profile: GearboxProfile,
  gear: number,
  topGear: number,
  revRatio: number,
): number {
  const redline = profile.idle + profile.sweep
  if (gear === topGear) {
    return redline * (
      TOP_GEAR_ENTRY_REV_RATIO +
      revRatio * (TOP_GEAR_MAXIMUM_REV_RATIO - TOP_GEAR_ENTRY_REV_RATIO)
    )
  }
  if (gear === 0) return profile.idle + profile.sweep * revRatio

  const drop = FIRST_GEAR_DROP -
    (FIRST_GEAR_DROP - HIGH_GEAR_DROP) * (gear - 1) / (topGear - 1)
  const entryFrequency = redline * (1 - drop)
  return entryFrequency + (redline - entryFrequency) * revRatio
}

function inGearRange(boundaries: readonly number[], gear: number, speed: number): boolean {
  const lower = boundaries[gear] ?? 0
  const upper = boundaries[gear + 1] ?? 1
  return speed >= lower - DOWNSHIFT_HYSTERESIS && speed <= upper + UPSHIFT_HYSTERESIS
}

function selectGear(
  boundaries: readonly number[],
  gearCount: number,
  speed: number,
  prior: number | undefined,
  corneringLoad: number,
): number {
  const gear = prior !== undefined && inGearRange(boundaries, prior, speed)
    ? prior
    : naturalGear(boundaries, speed)
  const topGear = gearCount - 1
  if (gear !== topGear) return gear
  if (prior === topGear && speed < KICKDOWN.entryLimit && corneringLoad >= CORNER_DOWNSHIFT_THRESHOLD) return topGear - 1
  if (prior === topGear - 1 && speed < KICKDOWN.releaseLimit && corneringLoad >= CORNER_DOWNSHIFT_RELEASE) return topGear - 1
  return topGear
}

export function calculateGearboxTone(
  car: CarId,
  speedRatio: number,
  throttle: number,
  previousGear?: number,
  cornering = 0,
): GearboxTone {
  const profile = GEARBOX_PROFILES[car]
  const boundaries = gearboxBoundaries(car)
  const speed = clamp(
    Number.isFinite(speedRatio) ? speedRatio : 0,
    0,
    1,
  )
  const prior =
    previousGear === undefined || !Number.isFinite(previousGear)
      ? undefined
      : Math.round(clamp(previousGear, 0, profile.gears - 1))
  const clampedThrottle = clamp(
    Number.isFinite(throttle) ? throttle : 0,
    0,
    1,
  )
  const corneringLoad = clamp(
    Number.isFinite(cornering) ? Math.abs(cornering) : 0,
    0,
    1,
  )
  const gear = selectGear(
    boundaries,
    profile.gears,
    speed,
    prior,
    corneringLoad,
  )
  const topGear = profile.gears - 1

  const lower = boundaries[gear] ?? 0
  const upper = boundaries[gear + 1] ?? 1
  const revRatio = clamp((speed - lower) / Math.max(MIN_GEAR_SPAN, upper - lower), 0, 1)

  return {
    gear,
    gearCount: profile.gears,
    revRatio,
    frequency: calculateFrequency(profile, gear, topGear, revRatio),
    coastFrequency: profile.idle + profile.sweep * speed,
    load: COAST_LOAD + clampedThrottle * (1 - COAST_LOAD),
    shift:
      prior === undefined || prior === gear
        ? 'none'
        : gear > prior
          ? 'up'
          : 'down',
  }
}
