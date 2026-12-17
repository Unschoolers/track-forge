import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { Report } from '../moderation/publicContentSafety.js'
import { isWeeklyCupId, SOLO_CUP_DIFFICULTY } from '../../../../src/domain/race/cupLeaderboard.js'
import { weeklyBoardPartition } from './cupPodium.js'
import { usesCupPartition } from './cupStorageLocation.js'
import { createCupRepository, type CupRepository } from './cupPartitionRepository.js'
import { requirePartitionGate, PARTITION_RETRIES } from './cupPartitionParticipant.js'
import { commitPartitionedCupMutation } from './cupPartitionSchedule.js'
import { cupRevision, hideCupContent, readCupContent, readCupReviewMetadata, type CupContent } from './cupContentSafety.js'

type Address = Pick<Report, 'cupWeek' | 'cupBoardId' | 'trackId' | 'revision'>
type PartitionContent = CupContent & { readonly leaderboardId: string; readonly revision: string }

function reportedBoard(address: Address): string {
  if (!address.cupBoardId) throw new Error('Missing reported Cup board.')
  if (address.cupWeek !== undefined &&
      (!isWeeklyCupId(address.cupWeek) || !usesCupPartition(address.cupWeek) ||
      weeklyBoardPartition(address.cupWeek, SOLO_CUP_DIFFICULTY) !== address.cupBoardId))
    throw new Error('Invalid reported Cup partition address.')
  return address.cupBoardId
}

async function partitionContent(repository: CupRepository, address: Address, token: string, revision: string) {
  const observed = await repository.read<PartitionContent>(address.trackId, token)
  if (!observed || observed.document.kind !== 'casual-cup-best') return
  if (observed.document.leaderboardId !== reportedBoard(address) || observed.document.revision !== revision)
    throw new Error('Reported Cup entry belongs to another selection.')
  return observed
}

/** The week is server-authored evidence metadata. Historical reports without
 * it retain their original records location; no cross-store fallback. */
export async function readReportedCupContent(config: ApiConfig, address: Address): Promise<CupContent | undefined> {
  const board = reportedBoard(address)
  if (address.cupWeek === undefined) return readCupContent(cosmosContainer(config, 'records'), board, address.trackId)
  const repository = createCupRepository(config, address.cupWeek)
  const gate = await requirePartitionGate(repository, address.cupWeek)
  return (await partitionContent(repository, address, gate.sessionToken, gate.document.revision))?.document
}

export async function readReportedCupReviewMetadata(config: ApiConfig, address: Address) {
  const board = reportedBoard(address)
  if (address.cupWeek === undefined)
    return readCupReviewMetadata(cosmosContainer(config, 'records'), board, address.trackId)
  const row = await readReportedCupContent(config, address)
  return row ? { id: row.id, kind: row.kind, name: row.name, _etag: row._etag } : undefined
}

export async function hideReportedCupContent(config: ApiConfig, address: Address): Promise<void> {
  const board = reportedBoard(address)
  if (address.cupWeek === undefined) return hideCupContent(cosmosContainer(config, 'records'), board, address.trackId, address.revision)
  const repository = createCupRepository(config, address.cupWeek)
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const gate = await requirePartitionGate(repository, address.cupWeek)
    const saved = await partitionContent(repository, address, gate.sessionToken, gate.document.revision)
    if (!saved) throw new HttpError(HTTP_STATUS.conflict, 'The reported Cup entry is no longer available.')
    if (saved.document.moderated) return
    if (cupRevision(saved.document) !== address.revision)
      throw new HttpError(HTTP_STATUS.conflict, 'The reported Cup entry has changed.')
    const document = { ...saved.document, moderated: true }
    // Advance the same gate as score improvement and withdrawal. A concurrent
    // best cannot restore the public identity after the moderation decision.
    if (await commitPartitionedCupMutation(repository, gate, gate.document.state, [{ kind: 'replace', document, etag: saved.etag }])) return
  }
  throw new HttpError(HTTP_STATUS.conflict, 'The reported Cup entry has changed.')
}
