import type { RaceReaction } from '@/domain/progression/trackChallenge'

/** A draft is never sent until an explicit action commits a reaction. */
export interface SavedChallengeReply {
  readonly version: 1
  readonly owner: string
  readonly messageId: string
  readonly content: string
  readonly operationId: string
  readonly policyVersion: string
  readonly reaction?: RaceReaction
}

export interface SavedChallengeReplyStore {
  put(reply: SavedChallengeReply): Promise<void>
  list(owner: string): Promise<readonly SavedChallengeReply[]>
  remove(operationId: string): Promise<void>
}
