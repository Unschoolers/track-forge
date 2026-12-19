import type { SavedChallengeReply, SavedChallengeReplyStore } from '@/application/progression/savedChallengeReplies'
import { holdUpdateUntilSaved } from '@/application/updates/updatePersistenceGate'
import { COMMUNITY_POLICY_VERSION } from '@/domain/community/publicContentPolicy'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { hasAcceptedCommunityPolicy, rememberCommunityPolicy } from '@/application/progression/communityConsent'
import { ownsReaction } from '@/domain/progression/reactionLoadout'
import type { RaceReaction } from '@/domain/progression/trackChallenge'
import { CloudHttpError } from '@/application/progression/cloudHttp'
import { challengeDeliveryMessage } from '@/application/progression/challengeDeliveryError'
import type { GhostReplyAction } from './ghostChallengeReply'

export class SavedReplyDraft {
  private record: SavedChallengeReply | undefined
  private pending: Promise<void> | undefined
  private release: (() => void) | undefined
  private intentRelease: (() => void) | undefined
  private desiredReaction: RaceReaction | undefined
  failed = false
  onChange: (() => void) | undefined
  constructor(private readonly store: SavedChallengeReplyStore, readonly owner: string,
    private readonly make: () => Promise<SavedChallengeReply>, initial?: SavedChallengeReply) { this.record = initial }

  start(): void { void this.save().catch(error => console.error('Could not save winning ghost', error)) }
  async save(): Promise<void> {
    if (this.pending !== undefined) return this.pending
    unfinished.add(this)
    this.release ??= holdUpdateUntilSaved()
    this.pending = (async () => {
      this.record ??= await this.make()
      await this.store.put(this.record)
      this.release?.()
      this.release = undefined
      this.failed = false
      unfinished.delete(this)
      this.onChange?.()
    })()
    try { await this.pending } catch (error) { this.failed = true; this.onChange?.(); throw error }
    finally { this.pending = undefined }
  }
  get value(): SavedChallengeReply | undefined { return this.record }
  async intent(reaction: RaceReaction): Promise<SavedChallengeReply> {
    this.desiredReaction ??= reaction
    this.intentRelease ??= holdUpdateUntilSaved()
    await this.save()
    if (!this.record) throw new Error('Saved reply unavailable.')
    if (!this.record.reaction) {
      this.record = { ...this.record, reaction: this.desiredReaction, policyVersion: COMMUNITY_POLICY_VERSION }
      await this.save()
    }
    this.intentRelease()
    this.intentRelease = undefined
    this.desiredReaction = undefined
    return this.record
  }
  async retry(): Promise<void> {
    if (this.desiredReaction) await this.intent(this.desiredReaction)
    else await this.save()
  }
  async updatePolicy(): Promise<SavedChallengeReply> {
    if (!this.record) throw new Error('Saved reply unavailable.')
    if (this.record.policyVersion !== COMMUNITY_POLICY_VERSION) {
      this.record = { ...this.record, policyVersion: COMMUNITY_POLICY_VERSION }
      await this.save()
    }
    return this.record
  }
  async remove(): Promise<void> {
    if (this.record) await this.store.remove(this.record.operationId)
  }
  async discard(): Promise<void> {
    if (this.pending !== undefined) {
      try { await this.pending } catch { /* A failed save is deliberately discarded below. */ }
    }
    await this.remove()
    this.release?.()
    this.intentRelease?.()
    this.release = undefined
    this.intentRelease = undefined
    unfinished.delete(this)
  }
}

const unfinished = new Set<SavedReplyDraft>()
export function stageSavedReply(store: SavedChallengeReplyStore, owner: string, make: () => Promise<SavedChallengeReply>): SavedReplyDraft {
  const draft = new SavedReplyDraft(store, owner, make)
  unfinished.add(draft)
  draft.start()
  return draft
}
/** Retry local saves without revealing or sending another account's content. */
export async function retryPendingReplySaves(): Promise<void> {
  const results = await Promise.allSettled([...unfinished].filter(draft => draft.failed).map(draft => draft.retry()))
  if (results.some(result => result.status === 'rejected')) throw new Error('Could not save a pending result.')
}
export function pendingReplyDrafts(owner: string): SavedReplyDraft[] {
  return [...unfinished].filter(draft => draft.owner === owner)
}
export async function savedReplyDrafts(store: SavedChallengeReplyStore, owner: string): Promise<SavedReplyDraft[]> {
  const records = await store.list(owner)
  const drafts = pendingReplyDrafts(owner)
  for (const record of records) {
    if (!drafts.some(draft => draft.value?.operationId === record.operationId)) {
      drafts.push(new SavedReplyDraft(store, owner, async () => record, record))
    }
  }
  return drafts
}

export function savedReplyAction(draft: SavedReplyDraft, cloud: CloudProgressPort, current: () => boolean,
  equippedReactions: () => readonly RaceReaction[]): GhostReplyAction {
  const action: GhostReplyAction = {
    reaction: draft.value?.reaction, status: draft.value?.reaction ? 'failed' : 'ready', equippedReactions,
    saveFailed: () => draft.failed, retrySave: () => draft.retry(),
    onSaveChange: changed => { draft.onChange = changed },
    policyAccepted: () => current() && hasAcceptedCommunityPolicy(cloud),
    async send() {
      if (!action.reaction || action.status === 'sending' || action.status === 'sent') return
      const reaction = action.reaction
      action.status = 'sending'
      try {
        if (!current()) throw new Error('Challenge account changed.')
        if (!ownsReaction(reaction, cloud.snapshot()?.progress?.driverProgress) ||
            (!draft.value?.reaction && !equippedReactions().includes(reaction))) throw new Error('Reaction is not equipped or unlocked.')
        await draft.intent(reaction)
        if (!current()) throw new Error('Challenge account changed.')
        await rememberCommunityPolicy(cloud)
        const reply = await draft.updatePolicy()
        if (!current()) throw new Error('Challenge account changed.')
        if (!cloud.replyTrackChallenge) throw new Error('Challenge reply unavailable.')
        await cloud.replyTrackChallenge(reply.messageId, reply.content, reply.reaction, undefined,
          { operationId: reply.operationId, policyVersion: reply.policyVersion })
        action.status = 'sent'
        await draft.remove()
        unfinished.delete(draft)
      } catch (error) {
        console.error('Challenge reply failed', error)
        action.errorMessage = error instanceof CloudHttpError && error.status === 426
          ? 'Your winning ghost is saved. Update Track Forge, then open Inbox to retry.'
          : challengeDeliveryMessage(error)
        action.status = 'failed'
      }
    },
  }
  return action
}
