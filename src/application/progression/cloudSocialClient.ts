import { decodeGiftHistoryPage, decodeGiftView, isGiftHistoryCursor, type GiftHistoryPage, type GiftView } from '@/domain/progression/giftWire'
import { isGiftKey } from '@/domain/progression/gifting'
import { decodeInboxBadge, decodeInboxPage, inboxId, type InboxBadge, type InboxPage } from '@/domain/progression/inbox'
import { decodeFriend, decodeFriends, relationshipId, type Friend, type FriendAction } from '@/domain/progression/friends'
import { COMMUNITY_POLICY_VERSION, type CommunityReportReason } from '@/domain/community/publicContentPolicy'
import { normalizeDisplayName } from '@/domain/track/trackCreator'
import { decodePaintTransaction, type PaintTransaction } from '@/domain/progression/paintTransaction'
import type { CloudAccountRequest } from './cloudAccountAccess'
import { object, personalHash, validatePublicTrackContent, isDigest, type CloudAccount } from './cloudProgressWire'

async function acceptedAcknowledgement(response: Response, errorMessage: string): Promise<void> {
  const result: unknown = await response.json()
  if (!object(result) || result.accepted !== true) throw new Error(errorMessage)
}

/** Social protocol and payload validation. The facade retains session and wallet ownership. */
export class CloudSocialClient {
  constructor(private readonly request: CloudAccountRequest, private readonly snapshot: () => CloudAccount | undefined) {}

  private inboxQuery(): URLSearchParams {
    const account = this.snapshot()
    if (!account?.inboxAllowed) throw new Error('Inbox unavailable.')
    return new URLSearchParams({ v: '2', ...(account.trackChallengesAllowed ? { challenges: '1' } : {}), ...(account.friendsAllowed ? { friends: '1' } : {}) })
  }

  async inbox(before?: string, signal?: AbortSignal, unreadOnly = false): Promise<InboxPage> {
    const query = this.inboxQuery()
    if (before) query.set('before', before)
    if (unreadOnly) query.set('unreadOnly', '1')
    return this.request(`inbox?${query}`, { method: 'GET' }, async response => {
      const page = decodeInboxPage(await response.json())
      if (!page) throw new Error('Invalid inbox response.')
      return page
    }, signal)
  }

  async inboxBadge(signal?: AbortSignal): Promise<InboxBadge> {
    const query = this.inboxQuery()
    query.set('unreadOnly', '1')
    query.set('badge', '1')
    return this.request(`inbox?${query}`, { method: 'GET' }, async response => {
      const badge = decodeInboxBadge(await response.json())
      if (!badge) throw new Error('Invalid inbox badge response.')
      return badge
    }, signal)
  }

  async friends(signal?: AbortSignal): Promise<readonly Friend[]> {
    if (!this.snapshot()?.friendsAllowed) throw new Error('Friends unavailable.')
    return this.request('friends', { method: 'GET' }, async response => {
      const items = decodeFriends(await response.json())
      if (!items) throw new Error('Invalid friends response.')
      return items
    }, signal)
  }

  async findFriend(name: string, signal?: AbortSignal): Promise<string> {
    if (!normalizeDisplayName(name)) throw new Error('Enter an exact player name.')
    return this.friendRequest({ action: 'find', name }, async response => {
      const result: unknown = await response.json()
      if (!object(result) || typeof result.name !== 'string' || normalizeDisplayName(result.name) !== result.name)
        throw new Error('Invalid player lookup.')
      return result.name
    }, signal)
  }

  async creatorFriend(trackId: string, request = false, signal?: AbortSignal): Promise<Friend | null> {
    if (!isDigest(trackId)) throw new Error('Invalid public track.')
    return this.friendRequest({ action: request ? 'creator-request' : 'creator-status', trackId }, async response => {
      const result: unknown = await response.json()
      if (!object(result)) throw new Error('Invalid creator friendship.')
      if (result.friend === null && !request) return null
      const friend = decodeFriend(result.friend)
      if (!friend) throw new Error('Invalid creator friendship.')
      return friend
    }, signal)
  }

  async requestFriend(name: string, signal?: AbortSignal): Promise<void> {
    if (!normalizeDisplayName(name)) throw new Error('Enter an exact player name.')
    await this.friendMutation({ action: 'request', name }, signal)
  }

  async actOnFriend(id: string, action: FriendAction, signal?: AbortSignal): Promise<void> {
    if (!relationshipId(id)) throw new Error('Invalid friendship.')
    await this.friendMutation({ action, id }, signal)
  }

  private async friendMutation(body: Record<string, unknown>, signal?: AbortSignal): Promise<void> {
    await this.friendRequest(body, response => acceptedAcknowledgement(response, 'Invalid friend acknowledgement.'), signal)
  }

  private friendRequest<T>(body: Record<string, unknown>, decode: (response: Response) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!this.snapshot()?.friendsAllowed) throw new Error('Friends unavailable.')
    return this.request('friends', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, decode, signal)
  }

  async sendTrackChallenge(recipient: string, content: string, policyVersion: string, signal?: AbortSignal): Promise<void> {
    if (!relationshipId(recipient) || policyVersion !== COMMUNITY_POLICY_VERSION) throw new Error('Enter a player name and accept the community rules.')
    validatePublicTrackContent(content)
    await this.trackChallengeMutation('inbox/challenges', { recipient, content, policyVersion }, signal)
  }

  async replyTrackChallenge(id: string, content: string, reaction?: import('@/domain/progression/trackChallenge').RaceReaction, signal?: AbortSignal, operation?: { readonly operationId: string; readonly policyVersion: string }): Promise<void> {
    if (!inboxId(id)) throw new Error('Invalid challenge.')
    validatePublicTrackContent(content)
    await this.trackChallengeMutation(`inbox/challenges/${encodeURIComponent(id)}`,
      { action: 'reply', content, policyVersion: operation?.policyVersion ?? COMMUNITY_POLICY_VERSION, ...(reaction === undefined ? {} : { reaction }),
        ...(operation ? { operationId: operation.operationId } : {}) }, signal)
  }

  async downloadTrackChallenge(id: string, revision: string, signal?: AbortSignal): Promise<string> {
    if (!this.snapshot()?.trackChallengesAllowed || !inboxId(id) || !isDigest(revision)) throw new Error('Track challenge unavailable.')
    return this.request(`inbox/challenges/${encodeURIComponent(id)}`, { method: 'GET' }, async response => {
      const result: unknown = await response.json()
      if (!object(result) || typeof result.content !== 'string') throw new Error('Invalid challenge response.')
      validatePublicTrackContent(result.content)
      if (await personalHash(result.content) !== revision) throw new Error('Challenge track changed.')
      return result.content
    }, signal)
  }

  async blockChallengeSender(id: string, signal?: AbortSignal): Promise<void> {
    if (!inboxId(id)) throw new Error('Invalid challenge.')
    await this.trackChallengeMutation(`inbox/challenges/${encodeURIComponent(id)}`, { action: 'block' }, signal)
  }

  async reportChallengeSender(id: string, reason: CommunityReportReason, signal?: AbortSignal): Promise<void> {
    if (!inboxId(id)) throw new Error('Invalid challenge.')
    await this.trackChallengeMutation(`inbox/challenges/${encodeURIComponent(id)}`, { action: 'report', reason }, signal)
  }

  private async trackChallengeMutation(path: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<void> {
    if (!this.snapshot()?.trackChallengesAllowed) throw new Error('Track challenges unavailable.')
    await this.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, response => acceptedAcknowledgement(response, 'Invalid challenge acknowledgement.'), signal)
  }

  async gifts(cursor?: string, signal?: AbortSignal): Promise<GiftHistoryPage> {
    if (cursor !== undefined && !isGiftHistoryCursor(cursor)) throw new Error('Invalid gift cursor.')
    return this.request(`gifts?${new URLSearchParams({ v: '2', ...(cursor ? { cursor } : {}) })}`, { method: 'GET' }, async response => {
      const page = decodeGiftHistoryPage(await response.json(), 2)
      if (!page) throw new Error('Invalid gift history.')
      return page
    }, signal)
  }

  async claimGift(key: string, signal?: AbortSignal): Promise<GiftView> {
    if (!isGiftKey(key)) throw new Error('Invalid gift key.')
    return this.request('gifts?v=2', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) }, async response => {
      const result: unknown = await response.json()
      const gift = object(result) ? decodeGiftView(result.gift, 2) : undefined
      if (!gift || gift.key !== key || (gift.status !== 'claimed' && gift.status !== 'already-owned'))
        throw new Error('Invalid gift receipt.')
      return gift
    }, signal)
  }

  async claimInboxGift(id: string, signal?: AbortSignal): Promise<PaintTransaction | undefined> {
    return this.request('inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action: 'claim' }) }, async response => {
      const result: unknown = await response.json()
      if (!object(result) || result.claimed !== true) throw new Error('Invalid gift acknowledgement.')
      // Older deployed APIs acknowledge the claim without returning its receipt.
      if (!('transaction' in result)) return undefined
      const receipt = decodePaintTransaction(result.transaction)
      if (receipt?.type !== 'inbox-gift' || !receipt.sourceId.startsWith('inbox:') || receipt.id !== `paint:${receipt.sourceId}`) throw new Error('Invalid gift receipt.')
      return receipt
    }, signal)
  }

  async markInboxRead(id: string, signal?: AbortSignal): Promise<void> {
    if (!this.snapshot()?.inboxAllowed) throw new Error('Inbox unavailable.')
    await this.request('inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }, async response => {
      const result: unknown = await response.json()
      if (!object(result) || result.read !== true) throw new Error('Invalid inbox acknowledgement.')
    }, signal)
  }
}
