import { AI_CATCH_UP, CAR_SPECS } from '@/domain/config'
import { clamp } from '@/domain/geometry/math'
import { raceProgress } from '@/domain/race/ranking'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import type { SpeedAssist } from '@/domain/race/vehiclePhysics'

/** Every difficulty uses the same linear catch-up curve. */
export function catchUpBonus(gapSeconds: number): number {
  if (!Number.isFinite(gapSeconds) || gapSeconds < AI_CATCH_UP.startGapSeconds) return 0
  const t = clamp((gapSeconds - AI_CATCH_UP.startGapSeconds) /
    (AI_CATCH_UP.fullGapSeconds - AI_CATCH_UP.startGapSeconds), 0, 1)
  return AI_CATCH_UP.initialSpeedBonus +
    (AI_CATCH_UP.maximumSpeedBonus - AI_CATCH_UP.initialSpeedBonus) * t
}

/** The assist belongs to each trailing car, not the closest rival as a group. */
export function rivalCatchUp(race: RaceState, rival: RaceVehicle): SpeedAssist | undefined {
  const player = race.vehicles.find((vehicle) => vehicle.player)
  if (!player || rival.player ||
    player.finishedAt !== null || rival.finishedAt !== null ||
    !player.grounded || player.currentSurface === 'grass') return undefined

  // Validated lap and gate progress outrank nearest-road projection. Never
  // reward a rival that is already ahead by accepted timing gates.
  if (rival.lap > player.lap ||
    (rival.lap === player.lap && rival.nextSector > player.nextSector)) return undefined

  const pointCount = race.path.points.length
  if (pointCount < 2) return undefined

  const playerProgress = raceProgress(player, pointCount, race.startPathIndex, race.reversed, race.routeKind)
  const rivalProgress = raceProgress(rival, pointCount, race.startPathIndex, race.reversed, race.routeKind)
  const sampleSpacing = race.path.totalLength / (race.path.closed ? pointCount : pointCount - 1)
  // A projected sample can wrap at the finish before its physical gate is
  // accepted. Do not treat that discontinuity as a lap-sized deficit.
  if (race.path.closed && rival.lap === player.lap && rival.nextSector === player.nextSector &&
    Math.abs(playerProgress - rivalProgress) > pointCount / 2) return undefined
  const distanceBehind = (playerProgress - rivalProgress) * sampleSpacing

  // Convert progress into time gap using road speed. A speed floor avoids
  // artificial boost spikes when either car brakes or recovers.
  const referenceSpeed = Math.max(player.speed, rival.speed, CAR_SPECS[player.car].max * AI_CATCH_UP.referenceSpeedFloorRatio)
  const bonus = catchUpBonus(distanceBehind / referenceSpeed)
  return bonus > 0 ? {
    multiplier: 1 + bonus,
    accelerationMultiplier: 1 + bonus,
    ceiling: Number.POSITIVE_INFINITY,
  } : undefined
}
