import { GAME_NAME } from '@/domain/gameBrand'
import { weeklyCup } from '@/domain/race/cupLeaderboard'
import { cupSnapshotRevisionPayload, isVerifiedCup, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'

/** During compatibility rollout the race, garage and reward consumers still
 * use the bundled schedule. Never start a different remotely configured Cup
 * until all those consumers and remote course loading support it. */
export function compatibleWeeklyCupRevision(week: number, configuration: WeeklyCupConfiguration): string {
  if (configuration.source !== 'bundled' || configuration.snapshot.week !== week ||
      cupSnapshotRevisionPayload(configuration.snapshot) !== cupSnapshotRevisionPayload(weeklyCup(week))) {
    throw new Error(`The Weekly Cup configuration changed. Update ${GAME_NAME} before racing.`)
  }
  return configuration.revision
}


/** The current race flow submits local times. Verified Cups require the
 * dedicated server-owned attempt protocol instead of this legacy flow. */
export function requireLegacyCupRace(configuration: WeeklyCupConfiguration | undefined): void {
  if (isVerifiedCup(configuration?.snapshot)) throw new Error('This Cup requires the server-verified race flow.')
}
