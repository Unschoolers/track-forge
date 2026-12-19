import type { AccountChoiceComparison, AccountChoiceSummary } from '../../../../src/domain/progression/accountChoice.js'
import { LEGENDARY_RACER_SUFFIX } from '../../../../src/domain/progression/outfits.js'
import { racerCardRarity } from '../../../../src/domain/progression/racerCards.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { publicProgress } from '../progression/progress.js'
import { readProgress } from '../progression/repository.js'

async function summarize(config: ApiConfig, userId: string): Promise<AccountChoiceSummary> {
  const stored = await readProgress(config, userId)
  if (!stored) return { userId, xp: 0, cans: 0, legendary: 0, revision: 0 }
  const progress = publicProgress(stored)
  const skins = Object.keys(progress.studioSkins ?? {}).length + Number(!!progress.vintageSkin) + Number(!!progress.monsterTruckSkin) + Number(!!progress.sleighSkin)
  const avatars = new Set(progress.ownedOutfits.filter(id => id.endsWith(`:${LEGENDARY_RACER_SUFFIX}`) || /^blue:racer-.+-l$/.test(id)))
  for (const reward of progress.avatarRewards ?? []) if (reward.rarity === 'Legendary') avatars.add(reward.outfitId)
  const cards = (progress.racerCards ?? []).filter(card => racerCardRarity(card.rank, card.entrants) === 'Legendary').length
  return { userId, xp: progress.driverProgress.totalXp, cans: progress.ledger.balance, legendary: skins + avatars.size + cards, revision: progress.revision }
}

/** Both owner IDs must already come from authenticated credentials. */
export async function compareAccountOwners(config: ApiConfig, guestId: string, existingId: string): Promise<AccountChoiceComparison> {
  const [guest, existing] = await Promise.all([summarize(config, guestId), summarize(config, existingId)])
  return { guest, existing }
}

export function sameComparison(first: AccountChoiceComparison, second: AccountChoiceComparison): boolean {
  return JSON.stringify(first) === JSON.stringify(second)
}
