import type { CarId } from '../../../../src/domain/carId.js'
import { equippedAvatar, legendaryOutfit, podiumOutfit } from '../../../../src/domain/progression/outfits.js'
import { RACER_CARD_RARITIES, awardOutfit, racerCardOutfit } from '../../../../src/domain/progression/racerCards.js'
import type { CupRacerAvatar } from '../../../../src/domain/race/cupLeaderboard.js'
import { normalizeDisplayName } from '../../../../src/domain/track/trackCreator.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { resolveChallengeRecipient } from '../auth/playerNames.js'
import { publicProgress, type PlayerProgress } from '../progression/progress.js'
import { creatorSafetyKey } from '../moderation/publicContentSafety.js'
import { readProgress } from '../progression/repository.js'
import { digest } from '../tracks/trackBackup.js'

interface AvatarRow {
  id: string
  name: string
  car: CarId
  creatorKey?: string
  userId?: string
}

export function selectCupAvatar(progress: PlayerProgress): CupRacerAvatar | undefined {
  const selected = equippedAvatar(progress.equippedOutfits, progress.ownedOutfits)
  if (!selected) return undefined
  const { car, outfitId } = selected
  const rarity = RACER_CARD_RARITIES.find(tier => racerCardOutfit(car, tier) === outfitId)
  if (rarity && progress.racerCards?.some(card => card.revealed && awardOutfit(card) === outfitId)) return { car, rarity }
  // Legacy podium ownership is an entitlement to the same Legendary artwork.
  if (outfitId === legendaryOutfit(car) && (progress.ownedOutfits.includes(podiumOutfit(car)) ||
      !progress.racerCards?.some(card => awardOutfit(card) === outfitId))) return { car, rarity: 'Legendary' }
  const reward = publicProgress(progress).avatarRewards?.find(item => item.outfitId === outfitId)
  return reward ? { car, rarity: reward.rarity } : undefined
}

function matchesOwner(row: AvatarRow, board: string, owner: string): boolean {
  return row.id === digest(JSON.stringify(['casual-cup-best', board, owner])) &&
    (row.creatorKey === undefined || row.creatorKey === creatorSafetyKey(owner))
}

/** Never identify historic records by display name alone. Verify the board-scoped
 * deterministic record ID and, when present, its creator key before reading inventory. */
async function ownerFor(config: ApiConfig, row: AvatarRow, board: string, viewer: string): Promise<string | null> {
  if (matchesOwner(row, board, viewer)) return viewer
  if (row.userId !== undefined) return matchesOwner(row, board, row.userId) ? row.userId : null
  if (normalizeDisplayName(row.name) !== row.name || row.name.toLowerCase() === 'track forge') return null
  const owner = await resolveChallengeRecipient(config, row.name)
  return owner && matchesOwner(row, board, owner) ? owner : null
}

/** The caller filters hidden rows first. Bounded point reads, deduplicated per result,
 * with no profile fetch on the rank-only or leader-ghost endpoints. */
export async function cupLeaderboardAvatars(config: ApiConfig, rows: readonly AvatarRow[], board: string, viewer: string): Promise<Map<string, CupRacerAvatar>> {
  const avatars = new Map<string, CupRacerAvatar>()
  const unique = [...new Map(rows.map(row => [row.id, row])).values()]
  for (let index = 0; index < unique.length; index += 6) {
    await Promise.all(unique.slice(index, index + 6).map(async row => {
      const owner = await ownerFor(config, row, board, viewer)
      if (!owner) return
      const progress = await readProgress(config, owner)
      if (!progress) return
      const avatar = selectCupAvatar(progress)
      if (avatar) avatars.set(row.id, avatar)
    }))
  }
  return avatars
}
