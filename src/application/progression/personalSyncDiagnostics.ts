import type { PersonalSyncDiagnostics, PersonalSyncKindDiagnostics } from './cloudProgressWire'

export function createPersonalSyncKindDiagnostics(): PersonalSyncKindDiagnostics {
  return { listed: 0, metadataPages: 0, payloadDownloads: 0, payloadChars: 0, skippedSeen: 0,
    skippedReconciled: 0, kindCheckpointHit: false, restored: 0, unchangedMerges: 0,
    unverifiedMerges: 0, trackNotRestored: 0, uploaded: 0, conflicts: 0,
    downloadReasons: { newVersion: 0, pendingWrite: 0, explicitRecovery: 0, reconciliationMissing: 0, reconciliationChanged: 0, ghostComparison: 0 } }
}

export function createPersonalSyncDiagnostics(explicit: boolean, recoverMissing: boolean): PersonalSyncDiagnostics {
  return { status: 'running', explicit, recoverMissing, manifestSeen: 0, reconciliationProofs: 0,
    checkpointWrites: 0, retirementRows: 0, pinnedTracks: 0, receivedReplayDownloads: 0,
    kinds: { track: createPersonalSyncKindDiagnostics(), score: createPersonalSyncKindDiagnostics(), ghost: createPersonalSyncKindDiagnostics() } }
}

export type PersonalSyncMergeResult = 'unverified' | 'unchanged' | 'restored'

export function recordPersonalSyncMerge(kind: PersonalSyncKindDiagnostics, before: number | undefined,
  after: number | undefined): PersonalSyncMergeResult {
  if (before === undefined || after === undefined) {
    kind.unverifiedMerges++
    return 'unverified'
  }
  if (before === after) {
    kind.unchangedMerges++
    return 'unchanged'
  }
  kind.restored++
  return 'restored'
}
