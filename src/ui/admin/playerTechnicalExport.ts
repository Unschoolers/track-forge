import { QUEST_KINDS, QUEST_REWARDS } from '@/domain/progression/quests'
import { decodeDriverProgress } from '@/domain/progression/driverXp'

type Data = Record<string, unknown>

export function technicalRecord(value: unknown): Data | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Data : undefined
}

export function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function count(value: unknown): number | null {
  return isCount(value) ? value : null
}

function size(value: unknown): number | null {
  if (Array.isArray(value)) return value.length
  const data = technicalRecord(value)
  return data ? Object.keys(data).length : null
}

function quest(value: unknown) {
  const data = technicalRecord(value)
  if (!data) return null
  const counts = technicalRecord(data.counts)
  const claimed = data.claimed
  return {
    id: count(data.id),
    counts: Object.fromEntries(QUEST_KINDS.map(kind => [kind, count(counts?.[kind])])),
    builtTrackCount: Array.isArray(data.builtTracks) ? data.builtTracks.length : null,
    claimed: Array.isArray(claimed) ? QUEST_REWARDS.filter(reward => claimed.includes(reward)) : null,
  }
}

/** Deliberately allowlisted and bounded. Never serialize arbitrary progress,
 * mastery keys, track IDs, user strings or authorization/receipt objects. */
export function createTechnicalExport(progress: Data): string {
  const quests = technicalRecord(progress.quests)
  const driver = decodeDriverProgress(progress.driverProgress)
  return JSON.stringify({
    schema: 'trackforge-admin-player-diagnostics-v1',
    omitted: 'Identifiers, private strings, track details, authorization, receipts and unlisted fields.',
    revision: count(progress.revision),
    quests: { daily: quest(quests?.daily), weekly: quest(quests?.weekly) },
    cosmetics: {
      paintGarageEntries: size(progress.paintGarage), ownedOutfits: size(progress.ownedOutfits),
      equippedOutfits: size(progress.equippedOutfits), racerCards: size(progress.racerCards),
    },
    seasonalProgressEntries: size(progress.seasonalProgress),
    driverProgress: driver ? {
      totalXp: driver.totalXp, masteryCourses: Object.keys(driver.mastery).length,
      claimedLevels: driver.claimedLevels ?? null, legacyReactionLevel: driver.legacyReactionLevel ?? null,
    } : null,
  }, null, 2)
}
