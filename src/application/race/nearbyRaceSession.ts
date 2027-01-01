import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import type { RaceState } from '@/domain/race/raceState'
import type { RaceResult, RaceSetup } from './raceSessionTypes'

const CLOCK_RESET_TICKS = 3
export const NEARBY_CLOCK_RESET_SECONDS = CLOCK_RESET_TICKS * RACE_TICK_SECONDS

export type NearbySessionRace = Pick<NearbyRace, 'update' | 'remotePoses' | 'recovered' | 'finish' | 'captureFinalFrame'> &
  Partial<Pick<NearbyRace, 'livePosition' | 'synchronizedElapsed' | 'paintChoices'>>

interface NearbyResultTiming {
  readonly alreadyFinished: boolean
  readonly finishTime: number | undefined
  readonly elapsedOffset: number
  readonly banked: number | undefined
}

export function updateNearbyRound(
  nearby: NearbySessionRace, state: RaceState, result: RaceResult | null, timing: NearbyResultTiming,
): RaceResult | null {
  const { alreadyFinished, finishTime, elapsedOffset, banked } = timing
  const player = state.vehicles.find((vehicle) => vehicle.player)
  if (!result) {
    if (player && banked !== undefined) nearby.update(player, state, banked)
    else if (player) nearby.update(player, state)
    return null
  }
  if (alreadyFinished) return result
  if (player) nearby.captureFinalFrame(player, state)
  if (result.playerTime === null) {
    nearby.finish(null)
    return result
  }
  const time = finishTime ?? result.playerTime + elapsedOffset
  if (banked === undefined) nearby.finish(time)
  else nearby.finish(time, banked)
  return { ...result, playerTime: time }
}

export function nearbyTimelineElapsed(
  state: RaceState, setup: RaceSetup, result: RaceResult | null, nearby: NearbySessionRace | undefined, pendingTime: number,
): number {
  if (setup.driftTrial && result?.outcome === 'timeout') return setup.driftTrial.timeLimitSeconds
  if (state.phase !== 'running') return state.elapsed
  if (setup.driftTrial) return state.elapsed + pendingTime
  return nearby?.synchronizedElapsed?.() ?? state.elapsed
}

export function alignNearbyDriftFrame(sharedElapsed: number, projectedElapsed: number, reportedTime: number, maxCatchUp: number) {
  // Put dropped wall time before the retained physics slice, including after frame-clock resets.
  const frameTime = Math.max(0, sharedElapsed - projectedElapsed)
  const availableTime = frameTime - reportedTime >= NEARBY_CLOCK_RESET_SECONDS ? reportedTime : frameTime
  const stepTime = Math.min(maxCatchUp, availableTime)
  return { stepTime, droppedTime: frameTime - stepTime }
}
