import type { CarId } from '../../../../src/domain/carId.js'
import { selectProfileAvatar } from '../../../../src/domain/progression/profileAvatars.js'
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
  return selectProfileAvatar({ ...progress, avatarRewards: publicProgress(progress).avatarRewards })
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

async function readAvatar(config: ApiConfig, row: AvatarRow, board: string, viewer: string) {
  const owner = await ownerFor(config, row, board, viewer)
  if (!owner) return
  const progress = await readProgress(config, owner)
  return progress ? selectCupAvatar(progress) : undefined
}

/** The caller filters hidden rows first. Bounded point reads, deduplicated per result,
 * with no profile fetch on the rank-only or leader-ghost endpoints. */
export async function cupLeaderboardAvatars(config: ApiConfig, rows: readonly AvatarRow[], board: string, viewer: string,
  onUnavailable: (error: unknown) => undefined): Promise<Map<string, CupRacerAvatar>> {
  const avatars = new Map<string, CupRacerAvatar>()
  const unique = [...new Map(rows.map(row => [row.id, row])).values()]
  for (let index = 0; index < unique.length; index += 6) {
    await Promise.all(unique.slice(index, index + 6).map(async row => {
      const avatar = await readAvatar(config, row, board, viewer).catch(onUnavailable)
      if (avatar) avatars.set(row.id, avatar)
    }))
  }
  return avatars
}
