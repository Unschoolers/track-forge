import { winterCard } from './winterCards.js'
import { isCollectibleOutfit } from './outfits.js'
import { QUEST_KINDS, type QuestKind, type QuestEvent } from './quests.js'
import { RACER_CARD_RARITIES, type RacerCardRarity, type SeasonalFeature, type SeasonalQuestDefinition, type AvatarReward } from './seasonalFeature.js'

const MAX_EVENTS = 16
const DAY_MS = 86_400_000
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function isRacerRarity(value: unknown): value is RacerCardRarity {
  return RACER_CARD_RARITIES.some(rarity => rarity === value)
}

function boundedInteger(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum
}

function validTitle(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && value.length <= 80
}

export function decodeSeasonalQuestFeatures(value: unknown): SeasonalFeature<'seasonal-quest'>[] {
  if (!Array.isArray(value) || value.length > MAX_EVENTS) throw new Error('Invalid seasonal catalog.')
  const ids = new Set<string>()
  return value.map(event => {
    if (!object(event) || typeof event.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(event.id) ||
        ids.has(event.id) || !validTitle(event.title) ||
        !boundedInteger(event.startsAt, 0, Number.MAX_SAFE_INTEGER) ||
        !boundedInteger(event.endsAt, event.startsAt + 1, 8_640_000_000_000_000) ||
        event.endsAt - event.startsAt > 90 * DAY_MS ||
        !boundedInteger(event.target, 1, 1000) ||
        !QUEST_KINDS.some(kind => kind === event.activity) || !isCollectibleOutfit(event.outfitId) || winterCard(event.outfitId) ||
        (event.rarity !== undefined && !isRacerRarity(event.rarity))) {
      throw new Error('Invalid seasonal event definition.')
    }
    ids.add(event.id)
    return { kind: 'seasonal-quest', gifting: 'after-release', id: event.id, preview: { mode: 'activity' }, definition: {
      id: event.id, title: event.title, startsAt: event.startsAt, endsAt: event.endsAt,
      activity: event.activity as QuestKind, target: event.target, outfitId: event.outfitId,
      ...(isRacerRarity(event.rarity) ? { rarity: event.rarity } : {}),
    } }
  })
}

export function seasonalQuestRarity(event: SeasonalQuestDefinition): RacerCardRarity {
  return event.rarity ?? 'Common'
}

export function seasonalQuestMatchesActivity(event: SeasonalQuestDefinition, occurredAt: number, activity: QuestEvent): boolean {
  const kinds: readonly QuestKind[] = activity.kind === 'build' ? ['build'] : activity.activities
  return occurredAt >= event.startsAt && occurredAt < event.endsAt && kinds.includes(event.activity)
}

/** Same activity/time/count transition for verified production input and local simulation. */
export function advanceSeasonalQuestCount(event: SeasonalQuestDefinition, count: number, occurredAt: number, activity: QuestEvent): number {
  return seasonalQuestMatchesActivity(event, occurredAt, activity) && count < event.target ? count + 1 : count
}

export function seasonalAvatarReward(event: SeasonalQuestDefinition): AvatarReward {
  return { outfitId: event.outfitId, label: event.title, rarity: seasonalQuestRarity(event) }
}

/** Account payload is untrusted; metadata must reference an actual owned outfit. */
export function decodeAvatarRewards(value: unknown, owned: readonly string[]): AvatarReward[] | undefined {
  if (!Array.isArray(value) || value.length > 128) return undefined
  const rewards: AvatarReward[] = []
  const ids = new Set<string>()
  for (const reward of value) {
    if (!object(reward) || !isCollectibleOutfit(reward.outfitId) || !owned.includes(reward.outfitId) ||
        ids.has(reward.outfitId) || !validTitle(reward.label) || !isRacerRarity(reward.rarity)) return undefined
    ids.add(reward.outfitId)
    rewards.push({ outfitId: reward.outfitId, label: reward.label, rarity: reward.rarity })
  }
  return rewards
}
