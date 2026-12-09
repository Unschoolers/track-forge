import type { TrackId } from '@/domain/model'
import { inboxId } from '@/domain/progression/inboxChallengeOrigin'
import { MAX_TRACK_EXPORT_CHARS } from '@/domain/track/trackCodec'

export const MAX_RECEIVED_GHOSTS_PER_TRACK = 10

/** One private signed replay per inbox message, independent of personal records. */
export interface ReceivedChallengeGhost {
  readonly owner: string
  readonly trackId: TrackId
  readonly messageId: string
  readonly content: string
}

export interface ReceivedChallengeGhostStore {
  list(owner: string, trackId: TrackId): Promise<readonly ReceivedChallengeGhost[]>
  put(ghost: ReceivedChallengeGhost, activeMessageId?: string): Promise<void>
  moveTrack?(from: TrackId, to: TrackId, protectedMessageId?: string): Promise<void>
}

function validRecord(ghost: ReceivedChallengeGhost): boolean {
  return ghost.owner.length > 0 && ghost.owner.length <= 256 && ghost.trackId.length > 0 &&
    inboxId(ghost.messageId) && ghost.content.length > 0 && ghost.content.length <= MAX_TRACK_EXPORT_CHARS
}

/** Inbox IDs start with a fixed-width creation timestamp. Sort by ID for stable ties. */
export function receivedGhostEvictions(existing: readonly ReceivedChallengeGhost[], incoming: ReceivedChallengeGhost, activeMessageId?: string): readonly string[] {
  if (!validRecord(incoming)) throw new Error('Invalid received ghost.')
  if (existing.some(ghost => ghost.owner !== incoming.owner || ghost.trackId !== incoming.trackId)) {
    throw new Error('Received ghost collection has inconsistent ownership.')
  }
  const previous = existing.find(ghost => ghost.messageId === incoming.messageId)
  if (previous && previous.content !== incoming.content) throw new Error('Inbox ghost payload changed.')
  const count = existing.length + Number(previous === undefined)
  const excess = Math.max(0, count - MAX_RECEIVED_GHOSTS_PER_TRACK)
  const evictable = existing.filter(ghost => ghost.messageId !== incoming.messageId && ghost.messageId !== activeMessageId)
    .sort((a, b) => a.messageId.localeCompare(b.messageId))
  if (evictable.length < excess) throw new Error('Received ghost collection cannot be reduced safely.')
  return evictable.slice(0, excess).map(ghost => ghost.messageId)
}

/** Merge bounded caches independently per account, preserving an explicitly saved rematch. */
export function mergeReceivedGhostCollections(rows: readonly ReceivedChallengeGhost[], target: TrackId, protectedMessageId?: string): readonly ReceivedChallengeGhost[] {
  const accounts = new Map<string, Map<string, ReceivedChallengeGhost>>()
  for (const row of rows) {
    if (!validRecord(row)) throw new Error('Invalid received ghost in migration.')
    const messages = accounts.get(row.owner) ?? new Map<string, ReceivedChallengeGhost>()
    accounts.set(row.owner, messages)
    const previous = messages.get(row.messageId)
    if (previous && previous.content !== row.content) throw new Error('Inbox ghost payload changed.')
    messages.set(row.messageId, { ...row, trackId: target })
  }
  return [...accounts.values()].flatMap(messages => [...messages.values()].sort((a, b) =>
    Number(b.messageId === protectedMessageId) - Number(a.messageId === protectedMessageId) ||
    b.messageId.localeCompare(a.messageId)).slice(0, MAX_RECEIVED_GHOSTS_PER_TRACK))
}
