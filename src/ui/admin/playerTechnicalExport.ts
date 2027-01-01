import { playerQuestData } from './playerQuestData'
import { QUEST_OBJECTIVES, QUEST_REWARDS, type QuestPeriod } from '@/domain/progression/quests'
import { decodeDriverProgress } from '@/domain/progression/driverXp'

import { playerRecord as technicalRecord, validCount as isCount, type AdminPlayerData as Data } from './playerData'

function count(value: unknown): number | null {
  return isCount(value) ? value : null
}

function size(value: unknown): number | null {
  if (Array.isArray(value)) return value.length
  const data = technicalRecord(value)
  return data ? Object.keys(data).length : null
}

function quest(value: unknown, period: QuestPeriod) {
  const data = technicalRecord(value)
  if (!data) return null
  const { counts, claimed } = playerQuestData(data, period)
  return {
    id: count(data.id),
    counts: Object.fromEntries(QUEST_OBJECTIVES.map(kind => [kind, count(counts?.[kind])])),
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
    quests: { daily: quest(quests?.daily, 'daily'), weekly: quest(quests?.weekly, 'weekly') },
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
