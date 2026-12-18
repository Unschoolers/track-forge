import { decodeRacerRef, type RacerRef } from '../contentStudio/racers.js'
import { LEGENDARY_RACER_SUFFIX } from './outfits.js'
import { isCarId, type CarId } from '../carId.js'
import { isWeeklyCupId, PODIUM_CUP_START, weeklyCup } from '../race/cupLeaderboard.js'

import { RACER_CARD_RARITIES, type RacerCardRarity, type SeasonalFeature } from './seasonalFeature.js'
export { RACER_CARD_RARITIES, type RacerCardRarity } from './seasonalFeature.js'

export const RACER_CARD_FEATURES = {
  Common: { kind: 'racer-card', gifting: 'after-release', id: 's1-common', definition: { rarity: 'Common', maxRank: Infinity, divisor: null }, preview: { rank: 26, entrants: 100 } },
  Rare: { kind: 'racer-card', gifting: 'after-release', id: 's1-rare', definition: { rarity: 'Rare', maxRank: Infinity, divisor: 4 }, preview: { rank: 6, entrants: 100 } },
  'Super Rare': { kind: 'racer-card', gifting: 'after-release', id: 's1-super-rare', definition: { rarity: 'Super Rare', maxRank: Infinity, divisor: 20 }, preview: { rank: 4, entrants: 100 } },
  Legendary: { kind: 'racer-card', gifting: 'after-release', id: LEGENDARY_RACER_SUFFIX, definition: { rarity: 'Legendary', maxRank: 3, divisor: null }, preview: { rank: 1, entrants: 100 } },
} as const satisfies Record<RacerCardRarity, SeasonalFeature<'racer-card'>>

function qualifies(rank: number, entrants: number, feature: SeasonalFeature<'racer-card'>): boolean {
  const { maxRank, divisor } = feature.definition
  return rank <= maxRank && (divisor === null || rank <= Math.floor(entrants / divisor))
}

export interface RacerCardAward {
  readonly week: number
  readonly car: CarId
  readonly rank: number
  readonly entrants: number
  readonly revealed: boolean
  /** Server-issued revision for awards from a published configuration. */
  readonly racerReward?: RacerRef
  readonly cupRevision?: string
}

export function racerCardRarity(rank: number, entrants: number): RacerCardRarity {
  for (const rarity of [...RACER_CARD_RARITIES].reverse()) {
    const feature = RACER_CARD_FEATURES[rarity]
    if (qualifies(rank, entrants, feature)) return feature.definition.rarity
  }
  return RACER_CARD_FEATURES.Common.definition.rarity
}

export function racerCardOutfit(car: CarId, rarity: RacerCardRarity): string {
  return `${car}:${RACER_CARD_FEATURES[rarity].id}`
}

export function awardOutfit(award: RacerCardAward): string {
  const rarity = racerCardRarity(award.rank, award.entrants)
  if (award.racerReward) {
    const suffix: Record<RacerCardRarity, string> = { Common: 'c', Rare: 'r', 'Super Rare': 's', Legendary: 'l' }
    return `blue:racer-${award.racerReward.id}-${suffix[rarity]}`
  }
  return racerCardOutfit(award.car, rarity)
}

function validAwardCup(week: number, car: CarId, revision: unknown): boolean {
  return revision === undefined ? car === weeklyCup(week).car :
    typeof revision === 'string' && /^[a-f0-9]{64}$/.test(revision)
}

function decodeAwardReward(value: unknown, cupRevision: unknown): RacerRef | undefined | null {
  if (value === undefined) return undefined
  if (cupRevision === undefined) return null
  try { return decodeRacerRef(value) } catch { return null }
}

function validPlacement(rank: unknown, entrants: unknown): rank is number {
  return typeof rank === 'number' && Number.isSafeInteger(rank) && rank >= 1 &&
    typeof entrants === 'number' && Number.isSafeInteger(entrants) && entrants >= rank
}

export function decodeRacerCardAwards(raw: unknown): RacerCardAward[] | undefined {
  if (!Array.isArray(raw) || raw.length > 4096) return undefined
  const result: RacerCardAward[] = []
  const weeks = new Set<number>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') return undefined
    const { week, car, rank, entrants, revealed, cupRevision, racerReward } = item as Record<string, unknown>
    if (!isWeeklyCupId(week) || week < PODIUM_CUP_START || weeks.has(week) ||
        !isCarId(car) || !validAwardCup(week, car, cupRevision) ||
        !validPlacement(rank, entrants) || typeof entrants !== 'number' ||
        typeof revealed !== 'boolean') return undefined
    const decodedReward = decodeAwardReward(racerReward, cupRevision)
    if (decodedReward === null) return undefined
    result.push({ week, car, rank, entrants, revealed, ...(decodedReward ? { racerReward: decodedReward } : {}), ...(typeof cupRevision === 'string' ? { cupRevision } : {}) })
    weeks.add(week)
  }
  return result
}
