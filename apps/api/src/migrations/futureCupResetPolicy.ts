import { decodeCupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'
import { decodeCupSnapshot, validCupDisplayTitle } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { cupSnapshotRevision, cupWeekPartition } from '../cups/historicalCupManifest.js'
import { digest } from '../tracks/trackBackup.js'

export const RESET_RECEIPT_ID = 'future-cup-reset-v1'
export const RESET_ROW_LIMIT = 32
const MAX_RESET_BYTES = 1_800_000

export interface ResetRow {
  readonly id: string
  readonly userId: string
  readonly kind: string
  readonly _etag: string
  readonly [key: string]: unknown
}

function validIdentity(row: ResetRow, week: number): boolean {
  return row.userId === cupWeekPartition(week) && typeof row.id === 'string' &&
    typeof row._etag === 'string' && row._etag.length > 0 && row.ttl === -1 && row.schemaVersion === 1
}

function validRevision(row: ResetRow, week: number): boolean {
  const snapshot = decodeCupSnapshot(row.snapshot)
  return !!snapshot && snapshot.week === week && row.revision === cupSnapshotRevision(snapshot) &&
    (row.displayTitle === undefined || validCupDisplayTitle(row.displayTitle))
}

function emptyLifecycle(row: ResetRow, week: number): boolean {
  const state = decodeCupLifecycle(row.state)
  return row.id === 'lifecycle-v1' && !!state && state.week === week && !state.writers.length &&
    state.advanceToken === null && state.committed === null && !state.finalization && !state.calendarAdjustments
}

function manifestBlocker(row: ResetRow, week: number): string | undefined {
  if (row.id !== 'manifest') return 'invalidManifestId'
  if (row.admission !== 'open') return 'manifestNotOpen'
  if (!validRevision(row, week)) return 'invalidManifestRevision'
  if (row.verifiedRecoveryCheckedAt !== undefined || row.verifiedClosureComplete !== undefined ||
      row.verifiedGhostsPrunedAt !== undefined) return 'manifestRecoveryMetadata'
}

function rowBlocker(row: ResetRow, week: number): string | undefined {
  if (!validIdentity(row, week)) return 'invalidDocumentIdentity'
  switch (row.kind) {
    case 'weekly-cup-manifest': return manifestBlocker(row, week)
    case 'weekly-cup-revision':
      return row.id === `revision:${row.revision}` && validRevision(row, week) ? undefined : 'invalidRevision'
    case 'weekly-cup-lifecycle': return emptyLifecycle(row, week) ? undefined : 'nonEmptyOrInvalidLifecycle'
    default: return 'unexpectedDocument'
  }
}

function eligible(row: ResetRow, week: number): boolean {
  return rowBlocker(row, week) === undefined
}

function rowDiagnostic(row: ResetRow, week: number) {
  const state = decodeCupLifecycle(row.state)
  const knownKind = ['weekly-cup-manifest', 'weekly-cup-revision', 'weekly-cup-lifecycle', RESET_RECEIPT_ID].includes(row.kind)
  return {
    kind: knownKind ? row.kind : 'unknown',
    reason: rowBlocker(row, week),
    identity: { partitionMatches: row.userId === cupWeekPartition(week), hasEtag: !!row._etag,
      schemaVersionMatches: row.schemaVersion === 1, permanentTtl: row.ttl === -1 },
    ...(row.kind === 'weekly-cup-manifest' ? { admission: ['open', 'locked', 'closed'].includes(String(row.admission)) ? row.admission : 'invalid',
      recoveryChecked: row.verifiedRecoveryCheckedAt !== undefined, closureComplete: row.verifiedClosureComplete !== undefined,
      ghostsPruned: row.verifiedGhostsPrunedAt !== undefined } : {}),
    ...(state ? { lifecycle: { week: state.week, writers: state.writers.map(writer => ({ week: writer.week, purpose: writer.purpose,
      writing: writer.writing === true, hasProof: !!writer.proof })), advancing: state.advanceToken !== null,
      committed: state.committed !== null, finalizing: !!state.finalization, calendarAdjustments: state.calendarAdjustments?.length ?? 0 } } : {}),
  }
}

export function resetRowDiagnostics(week: number, rows: readonly ResetRow[]) {
  const rollbackBytes = Buffer.byteLength(JSON.stringify(resetReceipt(week, rows)), 'utf8')
  return { documentCount: rows.length, rowLimit: RESET_ROW_LIMIT, rowLimitExceeded: rows.length > RESET_ROW_LIMIT,
    rollbackBytes, rollbackByteLimit: MAX_RESET_BYTES, rollbackByteLimitExceeded: rollbackBytes > MAX_RESET_BYTES,
    duplicateIds: new Set(rows.map(row => row.id)).size !== rows.length, rows: rows.map(row => rowDiagnostic(row, week)) }
}

/** Preserve exact user fields and the observed ETag; omit only Cosmos system metadata. */
function rollbackRow(row: ResetRow): ResetRow {
  const { _rid: _rid, _self: _self, _attachments: _attachments, _ts: _ts, ...document } = row
  return document
}

export function resetReceipt(week: number, rows: readonly ResetRow[]) {
  const documents = rows.map(rollbackRow)
  return { id: RESET_RECEIPT_ID, userId: cupWeekPartition(week), kind: RESET_RECEIPT_ID,
    schemaVersion: 1, ttl: -1, week, documents, digest: digest(JSON.stringify(documents)) }
}

function validReceipt(row: ResetRow, week: number): boolean {
  if (!validIdentity(row, week) || row.id !== RESET_RECEIPT_ID || row.kind !== RESET_RECEIPT_ID ||
      row.week !== week || !Array.isArray(row.documents)) return false
  return row.documents.length > 0 && row.documents.length <= RESET_ROW_LIMIT &&
    row.documents.every(document => document && eligible(document as ResetRow, week)) &&
    row.digest === digest(JSON.stringify(row.documents))
}

export function inspectResetRows(week: number, rows: readonly ResetRow[]) {
  if (rows.length === 1 && rows[0] && validReceipt(rows[0], week)) return { blocked: false, deletions: [] as ResetRow[] }
  if (rows.length > RESET_ROW_LIMIT || rows.some(row => !eligible(row, week)) ||
      new Set(rows.map(row => row.id)).size !== rows.length) return { blocked: true, deletions: [] as ResetRow[] }
  const deletions = rows.map(rollbackRow).sort((a, b) => a.id.localeCompare(b.id))
  if (Buffer.byteLength(JSON.stringify(resetReceipt(week, deletions)), 'utf8') > MAX_RESET_BYTES)
    return { blocked: true, deletions: [] as ResetRow[] }
  return { blocked: false, deletions }
}
