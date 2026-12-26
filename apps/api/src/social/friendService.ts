import type { SocialNotificationPublisher } from '../notifications/notificationEvents.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { Friend, FriendAction, FriendAvatar, FriendRequestEvent } from '../../../../src/domain/progression/friends.js'
import { readGuestIdentity } from '../auth/identityStore.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { friendEdges, mutateFriendship, type Edge } from './friendRepository.js'
import { HttpError } from '../http/http.js'
import { registeredPlayerName, resolveChallengeRecipient } from '../auth/playerNames.js'
import { cosmosPublicContentSafety, creatorSafetyKey } from '../moderation/publicContentSafety.js'
import { readProgress } from '../progression/repository.js'
import { selectCupAvatar } from '../cups/cupLeaderboardAvatars.js'
import { cosmosTrackMarketplace, TrackMarketplace } from '../marketplace/trackMarketplace.js'
import { digest } from '../tracks/trackBackup.js'
import { formatPlayerReference, playerReferenceInput } from '../../../../src/domain/progression/playerReference.js'

const DAY = 86_400_000

async function available(config: ApiConfig, owner: string, peer: string): Promise<boolean> {
  if (owner === peer) return false
  if (peer.startsWith('guest_')) {
    const identity = await readGuestIdentity(config, peer)
    if (identity?.kind !== 'registered' || identity.state !== 'active') return false
  }
  try { await Promise.all([requireAccountNotDeleting(config, owner), requireAccountNotDeleting(config, peer)]) }
  catch (error) { if (error instanceof HttpError && error.status === 410) return false; throw error }
  const safety = cosmosPublicContentSafety(config)
  const ownerKey = creatorSafetyKey(owner), peerKey = creatorSafetyKey(peer)
  const [a, b, suspended] = await Promise.all([safety.blocked(owner), safety.blocked(peer), safety.suspendedAmong([ownerKey, peerKey])])
  return !suspended.size && !a.some(entry => entry.key === peerKey) && !b.some(entry => entry.key === ownerKey)
}
async function requireAvailable(config: ApiConfig, owner: string, peer: string): Promise<void> {
  if (!await available(config, owner, peer)) throw new HttpError(HTTP_STATUS.notFound, 'Player unavailable.')
}
export async function findFriendName(config: ApiConfig, owner: string, raw: unknown): Promise<string> {
  const peer = await resolveChallengeRecipient(config, raw)
  if (!peer) throw new HttpError(HTTP_STATUS.notFound, 'Player unavailable.')
  await requireAvailable(config, owner, peer)
  const name = await registeredPlayerName(config, peer)
  if (!name) throw new HttpError(HTTP_STATUS.notFound, 'Player unavailable.')
  return name
}
export async function requestFriend(config: ApiConfig, owner: string, raw: unknown, now: number, notify: SocialNotificationPublisher): Promise<void> {
  const [peer, ownName] = await Promise.all([resolveChallengeRecipient(config, raw), registeredPlayerName(config, owner)])
  if (!ownName) throw new HttpError(HTTP_STATUS.conflict, 'Register your player name first.')
  if (!peer) throw new HttpError(HTTP_STATUS.notFound, 'Player unavailable.')
  await requestFriendPeer(config, owner, peer, now, notify)
}
async function requestFriendPeer(config: ApiConfig, owner: string, peer: string, now: number, notify: SocialNotificationPublisher): Promise<Edge | undefined> {
  const container = cosmosContainer(config, 'players')
  const edge = await mutateFriendship(container, owner, peer, now,
    { action: 'request', authorize: () => requireAvailable(config, owner, peer) })
  if (edge?.state === 'outgoing') await notify({
    type: 'friend_request.received', id: edge.id, recipientId: peer, occurredAt: edge.createdAt, variables: {},
  })
  return edge
}

export async function creatorFriend(config: ApiConfig, owner: string, trackId: unknown, now: number,
  { request, notify }: { request: boolean; notify: SocialNotificationPublisher }): Promise<Friend | null> {
  if (typeof trackId !== 'string') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid public track.')
  const market = new TrackMarketplace(cosmosTrackMarketplace(config), undefined, cosmosPublicContentSafety(config))
  const peer = await market.resolveCreator(owner, trackId)
  await requireAvailable(config, owner, peer)
  const name = await registeredPlayerName(config, peer)
  if (!name) throw new HttpError(HTTP_STATUS.notFound, 'Player unavailable.')
  if (request && !await registeredPlayerName(config, owner)) throw new HttpError(HTTP_STATUS.conflict, 'Register your player name first.')
  const edge = request ? await requestFriendPeer(config, owner, peer, now, notify)
    : (await friendEdges(cosmosContainer(config, 'players'), owner, now)).find(item => item.peer === peer)
  return edge ? { id: edge.id, name, state: edge.state } : null
}
export async function actOnFriend(config: ApiConfig, owner: string, id: string, action: FriendAction, now: number): Promise<void> {
  const container = cosmosContainer(config, 'players')
  const edge = (await friendEdges(container, owner, now)).find(item => item.id === id)
  if (!edge) throw new HttpError(HTTP_STATUS.notFound, 'Friendship unavailable.')
  if (action === 'block') {
    const name = await registeredPlayerName(config, edge.peer)
    await cosmosPublicContentSafety(config).setBlock(owner, { key: creatorSafetyKey(edge.peer), name: name ?? 'Blocked player' })
  }
  await mutateFriendship(container, owner, edge.peer, now, { action: action === 'block' ? 'remove' : action, expected: id,
    authorize: action === 'accept' ? () => requireAvailable(config, owner, edge.peer) : undefined })
}

/** Accept only an opaque relationship ID (or a legacy exact name already on the friend list). */
export async function challengeFriend(config: ApiConfig, owner: string, recipient: unknown, now: number): Promise<string> {
  const edges = (await friendEdges(cosmosContainer(config, 'players'), owner, now)).filter(edge => edge.state === 'accepted')
  const selected = edges.find(edge => edge.id === recipient)
  const peer = selected?.peer ?? (typeof recipient === 'string' && recipient.length <= 24 ? await resolveChallengeRecipient(config, recipient) : null)
  if (!peer || !edges.some(edge => edge.peer === peer)) throw new HttpError(HTTP_STATUS.notFound, 'Choose an accepted friend.')
  await requireAvailable(config, owner, peer)
  return peer
}
/** Resolves only an accepted relationship ID owned by the requesting player. */
export async function availableFriendByRelationship(config: ApiConfig, owner: string, relationship: string, now: number): Promise<string | undefined> {
  const edges = await friendEdges(cosmosContainer(config, 'players'), owner, now)
  const peer = edges.find(edge => edge.id === relationship && edge.state === 'accepted')?.peer
  if (peer && await available(config, owner, peer)) return peer
}
export async function requireAcceptedFriend(config: ApiConfig, owner: string, peer: string, now: number): Promise<void> {
  const edges = await friendEdges(cosmosContainer(config, 'players'), owner, now)
  if (!edges.some(edge => edge.peer === peer && edge.state === 'accepted')) throw new HttpError(HTTP_STATUS.notFound, 'Friendship unavailable.')
  await requireAvailable(config, owner, peer)
}

async function activeDay(config: ApiConfig, peer: string): Promise<number | undefined> {
  try {
    const row = (await withCosmosRetry(() => cosmosContainer(config, 'players').item('inbox-presence', peer)
      .read<{ userId: string; kind: string; lastConnectedAt: number }>())).resource
    if (!row) return undefined
    if (row.userId !== peer || row.kind !== 'inbox-presence' || !Number.isSafeInteger(row.lastConnectedAt) || row.lastConnectedAt < 0)
      throw new Error('Invalid friend presence.')
    return Math.floor(row.lastConnectedAt / DAY)
  } catch (error) { if (!isNotFoundError(error)) throw error; return undefined }
}
export async function earnedAvatar(config: ApiConfig, peer: string): Promise<FriendAvatar | undefined> {
  const progress = await readProgress(config, peer)
  if (!progress) return undefined
  return selectCupAvatar(progress)
}
async function visibleName(config: ApiConfig, owner: string, edge: Edge): Promise<string | null> {
  return await available(config, owner, edge.peer) ? registeredPlayerName(config, edge.peer) : null
}
export function friendAvatarFields(avatar: FriendAvatar | undefined) {
  return avatar ? ('starterId' in avatar ? { starterAvatar: avatar } : { avatar }) : {}
}
async function describe(config: ApiConfig, owner: string, edge: Edge, onUnavailable: (error: unknown) => undefined): Promise<Friend | null> {
  const name = await visibleName(config, owner, edge)
  if (!name) return null
  const base: Friend = { id: edge.id, name, state: edge.state }
  if (edge.state !== 'accepted') return base
  const [lastActiveDay, avatar] = await Promise.all([
    activeDay(config, edge.peer).catch(onUnavailable),
    earnedAvatar(config, edge.peer).catch(onUnavailable),
  ])
  const playerReference = formatPlayerReference(digest(playerReferenceInput(edge.peer)))
  return { ...base, playerReference, ...(lastActiveDay === undefined ? {} : { lastActiveDay }), ...friendAvatarFields(avatar) }
}
async function boundedMap<T, R>(items: readonly T[], map: (item: T) => Promise<R>): Promise<R[]> {
  const result: R[] = []
  for (let i = 0; i < items.length; i += 8) result.push(...await Promise.all(items.slice(i, i + 8).map(map)))
  return result
}
export async function listFriends(config: ApiConfig, owner: string, now: number, onUnavailable: (error: unknown) => undefined): Promise<Friend[]> {
  const edges = await friendEdges(cosmosContainer(config, 'players'), owner, now)
  const items = await boundedMap(edges, edge => describe(config, owner, edge, onUnavailable))
  return items.filter((item): item is Friend => item !== null).sort((a, b) => a.name.localeCompare(b.name))
}
export async function friendRequestEvents(config: ApiConfig, owner: string, now: number) {
  const edges = (await friendEdges(cosmosContainer(config, 'players'), owner, now)).filter(edge => edge.state === 'incoming')
  const events = await boundedMap(edges, async edge => {
    const sender = await visibleName(config, owner, edge)
    const event: FriendRequestEvent | null = sender ? { kind: 'friend-request', sender, relationshipId: edge.id } : null
    return event ? { event, sourceId: edge.id, createdAt: edge.createdAt } : null
  })
  return events.filter((item): item is NonNullable<typeof item> => item !== null)
}
