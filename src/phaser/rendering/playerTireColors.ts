import type { CarId } from '@/domain/model'
import { PAINT_COLORS, type PaintColor } from '@/domain/progression/paintColors'
import type { RaceParticle, SkidMark } from '@/domain/race/effects'

interface TireAppearance {
  readonly car: CarId
  readonly streaks?: PaintColor | undefined
  readonly smoke?: PaintColor | undefined
}

export interface PlayerTireColors {
  readonly vehicleId: string
  readonly streaks: number | undefined
  readonly smoke: number | undefined
}

const RGB_RADIX = 16

function tint(swatch: PaintColor | undefined): number | undefined {
  return swatch ? Number.parseInt(PAINT_COLORS[swatch].swatch.slice(1), RGB_RADIX) : undefined
}

/** Resolve once per race. Trial colors affect only their own cosmetic slot. */
export function playerTireColors(vehicleId: string | undefined, equipment: TireAppearance, trial?: TireAppearance): PlayerTireColors | undefined {
  if (!vehicleId) return undefined
  const streaks = tint(trial?.streaks ?? equipment.streaks)
  const smoke = tint(trial?.smoke ?? equipment.smoke)
  return streaks === undefined && smoke === undefined ? undefined : { vehicleId, streaks, smoke }
}

export function tireStreakTint(skid: SkidMark, colors: PlayerTireColors | undefined): number | undefined {
  return skid.street && colors && skid.vehicleId === colors.vehicleId ? colors.streaks : undefined
}

/** Tire smoke descriptors are emitted on asphalt; both brake and drift births use the selected tint. */
export function tireSmokeTint(smoke: RaceParticle, colors: PlayerTireColors | undefined): number | undefined {
  return smoke.kind === 'tire-smoke' && colors && smoke.vehicleId === colors.vehicleId ? colors.smoke : undefined
}
