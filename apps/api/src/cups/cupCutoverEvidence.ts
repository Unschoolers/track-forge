import type { ApiConfig } from '../infrastructure/config.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/httpError.js'
import { createCupRepository } from './cupPartitionRepository.js'
import { FIRST_PARTITIONED_CUP_WEEK } from './cupStorageLocation.js'
import { isDigest } from '../tracks/trackBackup.js'

export const CUP_CUTOVER_EVIDENCE_ID = 'cutover-validation-v1'
export const CUP_CUTOVER_STORAGE_CHECKS = ['independent-lock-contention', 'conditional-batch-rollback', 'scoped-session-read', 'owner-fence-and-idempotent-receipt'] as const

export interface CupCutoverEvidence {
  readonly id: typeof CUP_CUTOVER_EVIDENCE_ID
  readonly kind: 'cup-cutover-evidence'
  readonly ttl: -1
  readonly schemaVersion: 1
  readonly accountEndpoint: string
  readonly testedRevision: string
  readonly validatedAt: number
  readonly storageChecks: readonly string[]
  readonly reportDigest: string
  readonly applicationRehearsalVerified: true
  readonly finalResetVerified: true
}

function validIdentity(row: CupCutoverEvidence, config: ApiConfig): boolean {
  return row.id === CUP_CUTOVER_EVIDENCE_ID && row.kind === 'cup-cutover-evidence' && row.ttl === -1 &&
    row.schemaVersion === 1 && row.accountEndpoint === config.cosmosEndpoint &&
    typeof row.testedRevision === 'string' && /^[a-f0-9]{40}$/.test(row.testedRevision)
}

function validReport(row: CupCutoverEvidence): boolean {
  return Number.isSafeInteger(row.validatedAt) && row.validatedAt > 0 && row.validatedAt <= Date.now() &&
    isDigest(row.reportDigest) && row.applicationRehearsalVerified === true && row.finalResetVerified === true &&
    Array.isArray(row.storageChecks) && row.storageChecks.length === CUP_CUTOVER_STORAGE_CHECKS.length &&
    CUP_CUTOVER_STORAGE_CHECKS.every((check, index) => row.storageChecks[index] === check)
}

/** Permanent operator evidence from the isolated independent-client rehearsal
 * and explicit application/reset checks. Not a feature flag or runtime toggle. */
export async function readDedicatedCupCutover(config: ApiConfig): Promise<CupCutoverEvidence | undefined> {
  const repository = createCupRepository(config, FIRST_PARTITIONED_CUP_WEEK)
  const observed = await repository.read<CupCutoverEvidence>(CUP_CUTOVER_EVIDENCE_ID)
  if (!observed) return
  const row = observed.document
  if (!validIdentity(row, config) || !validReport(row)) throw new Error('Invalid dedicated Cup cutover evidence.')
  return row
}

export async function requireDedicatedCupCutover(config: ApiConfig): Promise<void> {
  if (!await readDedicatedCupCutover(config))
    throw new HttpError(HTTP_STATUS.conflict, 'Dedicated Cup cutover requires recorded live Session and application rehearsal evidence.')
}
