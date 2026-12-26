import type { OperationInput } from '@azure/cosmos'
import { BUNDLED_RACERS } from '../../../../src/domain/dialogue/identity.js'
import { decodeMemories, mergeMemories, type DialogueMemory } from '../../../../src/domain/dialogue/memory.js'
import { deletionJobId } from '../account/accountDeletionContract.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { observePartitionSession, transientPartitionFence } from '../infrastructure/partitionSessionFence.js'
import { writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'
import { readProgress } from '../progression/repository.js'

const KIND = 'racer-dialogue-memory'
const MAX_WRITE_ATTEMPTS = 4
const BUNDLED_IDS = new Set(Object.values(BUNDLED_RACERS))

export interface RacerDialogueOwner {
  readonly config: ApiConfig
  readonly userId: string
  readonly racerId: string
}

interface MemoryItem {
  readonly id: string
  readonly userId: string
  readonly kind: string
  readonly entries: unknown
  readonly _etag: string
}

const address = (racerId: string) => `${KIND}:${racerId}`

async function readItem({ config, userId, racerId }: RacerDialogueOwner): Promise<MemoryItem | undefined> {
  const container = cosmosContainer(config, 'players')
  const sessionToken = await observePartitionSession(container, 'userId', userId, deletionJobId)
  if (!sessionToken) throw new HttpError(HTTP_STATUS.gone, 'This account is being deleted. Sign out on this device.')
  const id = address(racerId)
  const item = container.item(id, userId)
  try {
    const row = (await withCosmosRetry(() => item.read<MemoryItem>({ sessionToken }))).resource
    if (!row) return undefined
    if (row.id !== id || row.userId !== userId || row.kind !== KIND || typeof row._etag !== 'string' || !row._etag) {
      throw new Error('Invalid stored dialogue history.')
    }
    return row
  } catch (error) {
    if (isNotFoundError(error)) return undefined
    throw error
  }
}

export async function readRacerDialogueMemories(owner: RacerDialogueOwner): Promise<readonly DialogueMemory[]> {
  const row = await readItem(owner)
  return row ? decodeMemories(row.entries) : []
}

function writeOperation(owner: RacerDialogueOwner, row: MemoryItem | undefined, entries: readonly DialogueMemory[]): OperationInput {
  const id = address(owner.racerId)
  const resourceBody = { id, userId: owner.userId, kind: KIND, entries: entries.map(entry => ({ ...entry })), ttl: -1 }
  return row ? { operationType: 'Replace', id, ifMatch: row._etag, resourceBody } : { operationType: 'Create', resourceBody }
}

async function requireEligibleRacer({ config, userId, racerId }: RacerDialogueOwner): Promise<void> {
  if (BUNDLED_IDS.has(racerId)) return
  const progress = await readProgress(config, userId)
  if (!progress?.racerCards?.some(card => card.revealed && card.racerReward?.id === racerId)) {
    throw new HttpError(HTTP_STATUS.forbidden, 'This racer is unavailable on your account.')
  }
}

/** The owner purge sweeps the containing partition. The write fence blocks recreation during deletion. */
export async function mergeRacerDialogueMemories(owner: RacerDialogueOwner, incoming: readonly DialogueMemory[]): Promise<readonly DialogueMemory[]> {
  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
    const row = await readItem(owner)
    const current = row ? decodeMemories(row.entries) : []
    const merged = mergeMemories(current, incoming)
    if (merged.length === current.length && merged.every((entry, index) => entry.id === current[index]?.id)) return merged
    if (!row) await requireEligibleRacer(owner)
    if (await writePlayerOwnerBatch(owner.config, owner.userId, [
      ...transientPartitionFence('userId', owner.userId, deletionJobId), writeOperation(owner, row, merged),
    ])) return merged
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Dialogue history changed. Retry.')
}
