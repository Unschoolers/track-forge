import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { HTTP_STATUS, isHttpSuccess } from '../http/httpStatus.js'
import type { Container } from '@azure/cosmos'
import { randomUUID } from 'node:crypto'
import { FRIEND_REQUEST_MS, MAX_FRIENDS, relationshipId, type FriendState } from '../../../../src/domain/progression/friends.js'
import { digest } from '../tracks/trackBackup.js'
import { HttpError } from '../http/http.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'

export const FRIEND_PARTITION = 'friendship-registry-v1'
const DAY = 86_400_000
const DAILY_LIMIT = 10
export type Edge = { id: string; peer: string; state: FriendState; createdAt: number }
type State = { id: string; userId: string; owner: string; kind: 'friend-list'; edges: Edge[]; day: number; sent: number; _etag?: string }
const idFor = (owner: string) => `friends:${digest(owner)}`
const validOwner = (owner: unknown): owner is string => isPlayerId(owner)

function validate(row: State, owner: string): void {
  if (row.id !== idFor(owner) || row.userId !== FRIEND_PARTITION || row.owner !== owner ||
      row.kind !== 'friend-list' || !row._etag || !Array.isArray(row.edges) || row.edges.length > MAX_FRIENDS ||
      !Number.isSafeInteger(row.day) || !Number.isSafeInteger(row.sent) || row.sent < 0 || row.sent > DAILY_LIMIT)
    throw new Error('Invalid friend list.')
  const peers = new Set<string>()
  for (const edge of row.edges) {
    if (!validOwner(edge.peer) || edge.peer === owner || peers.has(edge.peer) || !relationshipId(edge.id) ||
        !['incoming', 'outgoing', 'accepted'].includes(edge.state) || !Number.isSafeInteger(edge.createdAt) || edge.createdAt < 0)
      throw new Error('Invalid friendship.')
    peers.add(edge.peer)
  }
}
async function read(container: Container, owner: string): Promise<State | undefined> {
  try {
    const row = (await withCosmosRetry(() => container.item(idFor(owner), FRIEND_PARTITION).read<State>())).resource
    if (row) validate(row, owner)
    return row
  } catch (error) { if (!isNotFoundError(error)) throw error; return undefined }
}
function live(edge: Edge, now: number): boolean {
  return edge.state === 'accepted' || edge.createdAt + FRIEND_REQUEST_MS > now
}
export async function friendEdges(container: Container, owner: string, now: number): Promise<Edge[]> {
  return (await read(container, owner))?.edges.filter(edge => live(edge, now)) ?? []
}
function next(owner: string, row: State | undefined, now: number): State {
  const day = Math.floor(now / DAY)
  return { id: idFor(owner), userId: FRIEND_PARTITION, owner, kind: 'friend-list',
    edges: row?.edges.filter(edge => live(edge, now)) ?? [], day, sent: row?.day === day ? row.sent : 0 }
}
function write(row: State | undefined, resourceBody: State) {
  return row?._etag ? { operationType: 'Replace' as const, id: row.id, ifMatch: row._etag, resourceBody }
    : { operationType: 'Create' as const, resourceBody }
}
function conflict(error: unknown): boolean {
  return isConflictError(error) || isPreconditionFailedError(error) || isNotFoundError(error)
}
function paired(a: Edge | undefined, b: Edge | undefined): boolean {
  return Boolean(a && b && a.id === b.id && a.createdAt === b.createdAt &&
    (a.state === 'accepted' ? b.state === 'accepted' : a.state === 'incoming' ? b.state === 'outgoing' : b.state === 'incoming'))
}
type Mutation = 'request' | 'accept' | 'decline' | 'remove'
function transition(a: State, b: State, action: Mutation, expected: string | undefined, now: number): boolean {
  const left = a.edges.find(edge => edge.peer === b.owner)
  const right = b.edges.find(edge => edge.peer === a.owner)
  if ((left || right) && !paired(left, right)) throw new Error('Inconsistent friendship.')
  if (action === 'request') {
    return requestTransition(a, b, left, now)
  }
  if (!left || !right) return false
  if (left.id !== expected) throw new HttpError(HTTP_STATUS.conflict, 'Friendship changed. Refresh.')
  if (action === 'accept') {
    if (left.state === 'accepted') return false
    if (left.state !== 'incoming') throw new HttpError(HTTP_STATUS.forbidden, 'Only the recipient can accept.')
    left.state = right.state = 'accepted'
  } else {
    if (action === 'decline' && left.state !== 'incoming') throw new HttpError(HTTP_STATUS.forbidden, 'Only the recipient can decline.')
    a.edges = a.edges.filter(edge => edge.id !== expected)
    b.edges = b.edges.filter(edge => edge.id !== expected)
  }
  return true
}
function requestTransition(a: State, b: State, left: Edge | undefined, now: number): boolean {
  if (left) return false
  if (a.sent >= DAILY_LIMIT || a.edges.length >= MAX_FRIENDS || b.edges.length >= MAX_FRIENDS)
    throw new HttpError(HTTP_STATUS.tooManyRequests, 'Friend request limit reached.')
  const id = randomUUID()
  a.sent++
  a.edges.push({ id, peer: b.owner, state: 'outgoing', createdAt: now })
  b.edges.push({ id, peer: a.owner, state: 'incoming', createdAt: now })
  return true
}
type FriendshipCommand = { action: Mutation; expected?: string; authorize?: (() => Promise<void>) | undefined }

function requireValidPair(owner: string, peer: string): void {
  if (!validOwner(owner) || !validOwner(peer) || owner === peer) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid friend.')
}

async function writeFriendship(container: Container, beforeLeft: State | undefined, left: State,
  beforeRight: State | undefined, right: State): Promise<boolean> {
  const operations = [write(beforeLeft, left), write(beforeRight, right)]
  const result = await withCosmosRetry(() => container.items.batch(operations, FRIEND_PARTITION))
  const statuses = result.result?.map(item => item.statusCode) ?? []
  if (statuses.length === operations.length && statuses.every(isHttpSuccess)) return true
  if (!statuses.some(code => code === HTTP_STATUS.conflict || code === HTTP_STATUS.preconditionFailed || code === HTTP_STATUS.notFound))
    throw new Error('Friendship transaction failed.')
  return false
}

export async function mutateFriendship(container: Container, owner: string, peer: string, now: number,
  { action, expected, authorize }: FriendshipCommand): Promise<Edge | undefined> {
  requireValidPair(owner, peer)
  for (let attempt = 0; attempt < 5; attempt++) {
    await authorize?.()
    const [a, b] = await Promise.all([read(container, owner), read(container, peer)])
    const left = next(owner, a, now), right = next(peer, b, now)
    const changed = transition(left, right, action, expected, now)
    const requestedEdge = action === 'request' ? left.edges.find(edge => edge.peer === peer) : undefined
    if (!changed) return requestedEdge
    await authorize?.()
    try {
      if (await writeFriendship(container, a, left, b, right)) return requestedEdge
    } catch (error) { if (!conflict(error)) throw error }
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Friendship changed. Retry.')
}

function withoutPeer(row: State, peer: string): State {
  const { _etag, ...document } = row
  return { ...document, edges: document.edges.filter(edge => edge.peer !== peer) }
}

/** Expired requests can have been pruned from only one list. The bounded
 * registry lookup also removes those reverse references during erasure. */
async function purgeReverseReference(container: Container, owner: string): Promise<boolean> {
  const result = await withCosmosRetry(() => container.items.query<string>({
    query: 'SELECT TOP 1 VALUE c.owner FROM c WHERE c.kind = "friend-list" AND EXISTS(SELECT VALUE e FROM e IN c.edges WHERE e.peer = @owner)',
    parameters: [{ name: '@owner', value: owner }],
  }, { partitionKey: FRIEND_PARTITION }).fetchAll())
  const peer = result.resources[0]
  if (peer === undefined) return true
  if (!validOwner(peer) || peer === owner) throw new Error('Invalid friendship erasure reference.')
  const row = await read(container, peer)
  if (row?.edges.some(edge => edge.peer === owner)) {
    const etag = row._etag
    if (!etag) throw new Error('Missing friendship concurrency token.')
    await withCosmosRetry(() => container.item(row.id, FRIEND_PARTITION).replace(withoutPeer(row, owner), {
      accessCondition: { type: 'IfMatch', condition: etag },
    }))
  }
  return false
}

/** Account purge includes expired pending edges, removing both sides with CAS.
 * At most one peer is processed per call. The existing deletion fence runs a second sweep. */
export async function purgeFriendStep(container: Container, owner: string): Promise<boolean> {
  const row = await read(container, owner)
  const edge = row?.edges[0]
  if (!row || !edge) {
    if (!await purgeReverseReference(container, owner)) return false
    if (!row) return true
    const etag = row._etag
    if (!etag) throw new Error('Missing friendship concurrency token.')
    try { await withCosmosRetry(() => container.item(row.id, FRIEND_PARTITION).delete({ accessCondition: { type: 'IfMatch', condition: etag } })) }
    catch (error) { if (!isNotFoundError(error)) throw error }
    return true
  }
  const peer = await read(container, edge.peer)
  const operations = [write(row, withoutPeer(row, edge.peer))]
  if (peer) operations.push(write(peer, withoutPeer(peer, owner)))
  const result = await withCosmosRetry(() => container.items.batch(operations, FRIEND_PARTITION))
  if (result.result?.length !== operations.length || !result.result.every(item => item.statusCode >= 200 && item.statusCode < 300))
    throw new Error('Friendship purge transaction failed.')
  return false
}
