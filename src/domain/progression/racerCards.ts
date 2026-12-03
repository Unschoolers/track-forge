import { isCarId, type CarId } from '../carId.js'
import { isWeeklyCupId, PODIUM_CUP_START, weeklyCup } from '../race/cupLeaderboard.js'

export const RACER_CARD_RARITIES = ['Common', 'Rare', 'Super Rare', 'Legendary'] as const
export type RacerCardRarity = typeof RACER_CARD_RARITIES[number]

export interface RacerCardAward {
  readonly week: number
  readonly car: CarId
  readonly rank: number
  readonly entrants: number
  readonly revealed: boolean
}

export function racerCardRarity(rank: number, entrants: number): RacerCardRarity {
  if (rank <= 3) return 'Legendary'
  if (rank <= Math.floor(entrants / 20)) return 'Super Rare'
  if (rank <= Math.floor(entrants / 4)) return 'Rare'
  return 'Common'
}

export function racerCardOutfit(car: CarId, rarity: RacerCardRarity): string {
  return car + ':s1-' + rarity.toLowerCase().replace(' ', '-')
}

export function awardOutfit(award: RacerCardAward): string {
  return racerCardOutfit(award.car, racerCardRarity(award.rank, award.entrants))
}

export function decodeRacerCardAwards(raw: unknown): RacerCardAward[] | undefined {
  if (!Array.isArray(raw) || raw.length > 4096) return undefined
  const result: RacerCardAward[] = []
  const weeks = new Set<number>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') return undefined
    const { week, car, rank, entrants, revealed } = item as Record<string, unknown>
    if (!isWeeklyCupId(week) || week < PODIUM_CUP_START || weeks.has(week) ||
        !isCarId(car) || car !== weeklyCup(week).car ||
        typeof rank !== 'number' || !Number.isSafeInteger(rank) || rank < 1 ||
        typeof entrants !== 'number' || !Number.isSafeInteger(entrants) || entrants < rank ||
        typeof revealed !== 'boolean') return undefined
    result.push({ week, car, rank, entrants, revealed })
    weeks.add(week)
  }
  return result
}
