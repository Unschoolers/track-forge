import { HTTP_STATUS } from '../http/httpStatus.js'
import type { SyncStore } from '../tracks/personalSyncStore.js'
import { digest } from '../tracks/trackBackup.js'
import { encodeContent, ensureDocumentFits, type CompressedContent } from '../infrastructure/compressedContent.js'
import { verifiedContent } from '../social/inboxRetirementArchive.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HttpError } from '../http/http.js'
import { inboxId } from '../../../../src/domain/progression/inboxChallengeOrigin.js'

export const receivedReplayId = (messageId: string) => digest(JSON.stringify(['personal-sync-received', messageId]))

interface ReplayDocument {
  readonly id: string
  readonly kind: 'personal-sync-received'
  readonly trackId: string
  readonly userId: string
  readonly messageId: string
  readonly hash: string
  readonly payload: CompressedContent
}

export function receivedReplayDocument(store: SyncStore, messageId: string, content: string): ReplayDocument {
  if (!inboxId(messageId)) throw new Error('Invalid received replay key.')
  const document = { id: receivedReplayId(messageId), kind: 'personal-sync-received' as const, trackId: store.partition,
    userId: store.userId, messageId, hash: digest(content), payload: encodeContent(content, store.maximum) }
  ensureDocumentFits(document)
  return document
}

export async function findReceivedReplay(store: SyncStore, messageId: string): Promise<{ messageId: string; hash: string; content: string } | undefined> {
  if (!inboxId(messageId)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid received replay key.')
  const id = receivedReplayId(messageId)
  let row: ReplayDocument | undefined
  try { row = (await withCosmosRetry(() => store.container.item(id, store.partition).read<ReplayDocument>())).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
  if (!row) return undefined
  if (row.id !== id || row.kind !== 'personal-sync-received' || row.userId !== store.userId ||
      row.trackId !== store.partition || row.messageId !== messageId) throw new Error('Invalid received replay.')
  return { messageId, hash: row.hash, content: verifiedContent(row, store.maximum) }
}

export async function readReceivedReplay(store: SyncStore, messageId: string) {
  const row = await findReceivedReplay(store, messageId)
  if (!row) throw new HttpError(HTTP_STATUS.notFound, 'Received replay not found.')
  return row
}
