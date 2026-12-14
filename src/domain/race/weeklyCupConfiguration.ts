import { isCarId } from '../carId.js'
import { podiumOutfit } from '../progression/outfits.js'
import { isWeeklyCupId, type weeklyCup } from './cupLeaderboard.js'
import { validCupReward } from './weeklyEvents.js'

export type CupSnapshot = ReturnType<typeof weeklyCup>
export const CUP_SNAPSHOT_VERSION = 1
const DAY_MS = 86_400_000

export interface WeeklyCupConfiguration {
  readonly schemaVersion: typeof CUP_SNAPSHOT_VERSION
  readonly revision: string
  readonly source: 'bundled' | 'published'
  readonly snapshot: CupSnapshot
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validTrackIds(value: unknown): value is string[] {
  return Array.isArray(value) && value.length === 3 && new Set(value).size === 3 &&
    value.every(id => typeof id === 'string' && id.length <= 120 && /^official-[a-z0-9-]+$/.test(id))
}

function validSpecial(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && value.length <= 64 && /^[a-z0-9-]+$/.test(value))
}

/** Validate the wire format without consulting the local calendar. Never
 * silently replace remote settings with a locally generated Cup. */
export function decodeCupSnapshot(value: unknown): CupSnapshot | undefined {
  if (!object(value)) return undefined
  const { week, trackIds, car, special, title, extraReward, startsAt, endsAt } = value
  if (!isWeeklyCupId(week) || !validTrackIds(trackIds) || !isCarId(car) || !validSpecial(special) ||
      typeof title !== 'string' || !title.trim() || title.length > 80 ||
      startsAt !== week * DAY_MS || endsAt !== (week + 7) * DAY_MS) return undefined
  if (extraReward !== undefined && !validCupReward(extraReward, car)) return undefined
  const reward = car + ':world-cup-racer'
  const podiumReward = podiumOutfit(car)
  if (value.reward !== reward || value.podiumReward !== podiumReward) return undefined
  return { week, trackIds: [...trackIds], car, special, title,
    extraReward: extraReward === undefined ? undefined : { skinId: extraReward.skinId, topRank: extraReward.topRank },
    startsAt, endsAt, reward, podiumReward }
}

export function decodeWeeklyCupConfiguration(value: unknown): WeeklyCupConfiguration | undefined {
  if (!object(value) || value.schemaVersion !== CUP_SNAPSHOT_VERSION ||
      typeof value.revision !== 'string' || !/^[a-f0-9]{64}$/.test(value.revision) ||
      (value.source !== 'bundled' && value.source !== 'published')) return undefined
  const snapshot = decodeCupSnapshot(value.snapshot)
  return snapshot ? { schemaVersion: CUP_SNAPSHOT_VERSION, revision: value.revision, source: value.source, snapshot } : undefined
}

/** Canonical bytes used by the server to identify an exact ruleset.
 * Preserve field order and the null representation of absent rewards. */
export function cupSnapshotRevisionPayload(cup: CupSnapshot): string {
  const extra = cup.extraReward
  return JSON.stringify([CUP_SNAPSHOT_VERSION, cup.week, cup.trackIds, cup.car, cup.special, cup.title,
    extra ? [extra.skinId, extra.topRank] : null, cup.reward, cup.podiumReward, cup.startsAt, cup.endsAt])
}
