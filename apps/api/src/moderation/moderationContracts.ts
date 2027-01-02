import type { CommunityReportKind, CommunityReportReason } from '../../../../src/domain/community/publicContentPolicy.js'

export const CREATOR_SUSPENSION_PARTITION = 'public-content-suspensions-v1'

export type ReviewAction = 'dismissed' | 'track-hidden' | 'cup-entry-hidden' | 'creator-suspended'
export type ReportInput = { kind: CommunityReportKind; reason: CommunityReportReason; revision: string; cupBoardId?: string; cupWeek?: number; cupLegacy?: true }
export type Report = ReportInput & {
  id: string; userId: string; trackId: string; creatorKey: string; createdAt: number;
  type: 'public-content-report'; review: 'pending' | ReviewAction; requestedReview?: ReviewAction; _etag?: string
}
export type ModerationLookup =
  | { scope: 'creator'; creatorKey: string }
  | { scope: 'content'; trackId: string; revision: string; cupBoardId?: string }
