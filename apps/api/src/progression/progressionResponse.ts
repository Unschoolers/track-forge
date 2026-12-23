import type { CarId } from '../../../../src/domain/carId.js'
import type { PaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { isCupPracticeOwner } from '../admin/adminIdentity.js'
import { accountDeletionEnabled } from '../account/accountDeletionStore.js'
import { rankedSubmissionEnabled } from '../racing/publicRankedRoutes.js'
import { publicProgress, refreshProgress, type PlayerProgress } from './progress.js'

export type ProgressResponse = { progress: PlayerProgress | null; transaction?: PaintTransaction; transactions?: readonly PaintTransaction[] }

export function progressionResponse(principal: { userId: string; kind: 'guest' | 'registered' }, result: ProgressResponse, now: number, featured: CarId, { supportsBackgrounds = false, expandedShop = true }: { supportsBackgrounds?: boolean; expandedShop?: boolean } = {}) {
  const { progress, transaction, transactions } = result
  const { userId, kind } = principal
  const registered = kind === 'registered'
  return { userId, accountKind: kind, progress: progress ? publicProgress(refreshProgress(progress, now), featured, supportsBackgrounds, expandedShop) : null,
        ...(isCupPracticeOwner(userId) ? { cupPracticeAllowed: true } : {}),
        ...(transaction ? { transaction } : {}),
        ...(transactions ? { transactions } : {}),
        ...(progress?.communityPolicyAcceptance ? { acceptedCommunityPolicyVersion: progress.communityPolicyAcceptance.version } : {}),
        trackBackupsAllowed: true, personalRecordsAllowed: true, inboxAllowed: registered, trackChallengesAllowed: registered, friendsAllowed: registered, ...(registered && rankedSubmissionEnabled() ? { rankedRacingAllowed: true } : {}), ...(accountDeletionEnabled() ? { accountDeletionAllowed: true } : {}) }
}
