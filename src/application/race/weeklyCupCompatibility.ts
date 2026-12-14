import { weeklyCup } from '@/domain/race/cupLeaderboard'
import { cupSnapshotRevisionPayload, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'

/** During compatibility rollout the race, garage and reward consumers still
 * use the bundled schedule. Never start a different remotely configured Cup
 * until all those consumers and remote course loading support it. */
export function compatibleWeeklyCupRevision(week: number, configuration: WeeklyCupConfiguration): string {
  if (configuration.source !== 'bundled' || configuration.snapshot.week !== week ||
      cupSnapshotRevisionPayload(configuration.snapshot) !== cupSnapshotRevisionPayload(weeklyCup(week))) {
    throw new Error('The Weekly Cup configuration changed. Update Track Forge before racing.')
  }
  return configuration.revision
}
