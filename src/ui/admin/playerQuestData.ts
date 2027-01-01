import { featuredCount, validFeaturedProgress } from '@/domain/progression/featuredQuests'
import type { QuestPeriod } from '@/domain/progression/quests'
import { playerRecord, validCount, type AdminPlayerData } from './playerData'

/** Combine the original fields and the optional verified objectives for read-only diagnostics. */
export function playerQuestData(data: AdminPlayerData | undefined, period: QuestPeriod) {
  const original = playerRecord(data?.counts)
  const featured = data?.featured
  const claimed = Array.isArray(data?.claimed) ? data.claimed : undefined
  if (!original || !validFeaturedProgress(featured, period, validCount(data?.id) ? data.id : 0)) {
    return { counts: original, claimed }
  }
  const counts: AdminPlayerData = { ...original, drift: featuredCount(featured, 'drift'), arcade: featuredCount(featured, 'arcade') }
  return { counts, claimed: claimed && [...claimed, ...(featured?.claimed ?? [])] }
}
