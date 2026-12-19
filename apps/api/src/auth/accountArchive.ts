import type { OperationInput } from '@azure/cosmos'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { deletionJobId } from '../account/accountDeletionContract.js'
import { progressDeletionFence } from '../account/accountDeletionStore.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { requirePartitionSession } from '../infrastructure/partitionSessionFence.js'
import { writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'
import { readGuestIdentity } from './identityStore.js'

type ArchiveMarker = { id: typeof deletionJobId; kind: 'account-archive'; userId: string; subject: string; replacementOwner: string; archivedAt: number }
type OccupiedMarker = { id: string; kind: string; userId: string; subject?: string; replacementOwner?: string; accountKind?: string; linkSubject?: string }
export class ArchiveOwnerDeleting extends HttpError {
  constructor() { super(HTTP_STATUS.conflict, 'The existing account is being deleted. Restart sign-in.') }
}
const RETRIES = 3
const conflict = () => new HttpError(HTTP_STATUS.conflict, 'The existing account changed. Retry sign-in.')

/** The archive marker deliberately occupies the deletion fence address but is
 * not a scheduled deletion job. No existing profile data are removed. */
export async function archiveReplacedOwner(config: ApiConfig, owner: string, subject: string, target: string): Promise<void> {
  const archive = createArchiveMarker(owner, subject, target)
  const players = cosmosContainer(config, 'players')
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const token = await requirePartitionSession(players, 'userId', owner)
    const marker = await readArchiveMarker(config, owner, token)
    if (marker) return checkOccupiedMarker(config, marker, archive)
    const identityOperation = await archiveIdentity(config, owner, subject)
    const progress = await progressDeletionFence(config, owner, archive.archivedAt, token)
    const operations: OperationInput[] = [{ operationType: 'Create', resourceBody: archive }]
    if (identityOperation) operations.push(identityOperation)
    if (progress) operations.push(progress)
    if (await writePlayerOwnerBatch(config, owner, operations)) return
  }
  // A failed acknowledgement is not proof of a failed write. Reconcile with
  // the same operation on retry; the binding saga must not guess or delete.
  throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Account archive temporarily unavailable. Retry sign-in.')
}

function createArchiveMarker(owner: string, subject: string, target: string): ArchiveMarker {
  if (!isPlayerId(owner) || !/^guest_[a-f0-9]{32}$/.test(target) || owner === target || !/^[0-9]{1,128}$/.test(subject) ||
      (!owner.startsWith('guest_') && owner !== subject)) throw new Error('Invalid account archive address.')
  return { id: deletionJobId, kind: 'account-archive', userId: owner, subject, replacementOwner: target, archivedAt: Date.now() }
}

async function checkOccupiedMarker(config: ApiConfig, marker: OccupiedMarker, archive: ArchiveMarker): Promise<void> {
  if (marker.id === deletionJobId && marker.kind === 'account-archive' && marker.userId === archive.userId &&
      marker.subject === archive.subject && marker.replacementOwner === archive.replacementOwner) return
  if (await deletingRegisteredGuest(config, marker, archive.userId, archive.subject)) throw new ArchiveOwnerDeleting()
  throw conflict()
}

async function readArchiveMarker(config: ApiConfig, owner: string, sessionToken: string): Promise<OccupiedMarker | undefined> {
  try {
    return (await withCosmosRetry(() => cosmosContainer(config, 'players').item(deletionJobId, owner).read<OccupiedMarker>({ sessionToken }))).resource ?? undefined
  } catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}

/** Only a matching registered-guest deletion job plus an irreversibly purging
 * identity proves the competing deletion won; unknown conflicts must remain fenced. */
async function deletingRegisteredGuest(config: ApiConfig, marker: OccupiedMarker, owner: string, subject: string): Promise<boolean> {
  if (!owner.startsWith('guest_') || marker.id !== deletionJobId || marker.kind !== 'guest-account-deletion-job' ||
      marker.userId !== owner || marker.accountKind !== 'registered' || marker.linkSubject !== subject) return false
  const identity = await readGuestIdentity(config, owner)
  return identity?.kind === 'registered' && identity.state === 'purging' && identity.linkSubject === subject
}

async function archiveIdentity(config: ApiConfig, owner: string, subject: string): Promise<OperationInput | undefined> {
  if (!owner.startsWith('guest_')) return undefined
  const identity = await readGuestIdentity(config, owner)
  if (identity?.kind !== 'registered' || identity.state !== 'active' || identity.linkSubject !== subject) throw conflict()
  return { operationType: 'Patch', id: identity.id, ifMatch: identity._etag, resourceBody: {
    condition: `FROM c WHERE c._etag = ${JSON.stringify(identity._etag)} AND c.kind = "registered" AND c.state = "active" AND c.linkSubject = ${JSON.stringify(subject)}`,
    operations: [{ op: 'set', path: '/state', value: 'archived' }],
  } }
}
