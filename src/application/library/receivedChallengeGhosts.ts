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
