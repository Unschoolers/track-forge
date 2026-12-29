import { readStorageValue, type KeyValueStore } from '@/application/ports/storage'
import type { PersonalSyncKind, PersonalSyncItem, PersonalSyncDiagnostics } from './cloudProgressWire'
import { readProtectedVersions } from './personalSyncReconciliation'

type PendingWrites = Partial<Record<PersonalSyncKind, Record<string, string>>>

function decodeManifest(raw: string | null): Manifest {
  const manifest: Manifest = JSON.parse(raw ?? '{"seen":[],"tracks":{}}')
  if (!manifest || !Array.isArray(manifest.seen) || !manifest.seen.every(id => typeof id === 'string') ||
      !manifest.tracks || typeof manifest.tracks !== 'object' ||
      (manifest.pendingWrites !== undefined && (!manifest.pendingWrites || typeof manifest.pendingWrites !== 'object' || Array.isArray(manifest.pendingWrites)))) {
    throw new Error('Invalid sync checkpoint; local data kept.')
  }
  return manifest
}

interface Manifest {
  seen: string[]
  tracks: Record<string, string>
  pendingTracks?: Record<string, string>
  pendingWrites?: PendingWrites
  reconciled?: PendingWrites
  protectedLegacyVersions?: string[]
}

function readHashes(value: unknown): Map<string, string> {
  if (value === undefined) return new Map()
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid sync checkpoint; local data kept.')
  const hashes = new Map<string, string>()
  for (const [key, hash] of Object.entries(value)) {
    if (!key || key.length > 512 || typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid sync checkpoint; local data kept.')
    hashes.set(key, hash)
  }
  return hashes
}

/** One account-scoped manifest owner; checkpoint before network mutations and after authoritative reconciliation. */
export function openPersonalSyncManifest(storage: KeyValueStore, owner: string, diagnostics: PersonalSyncDiagnostics, check: () => void) {
  const key = `trackforge-personal-sync-manifest-v1:${owner}`
  const raw = readStorageValue(storage, key)
  if (raw === undefined) throw new Error('Could not read sync checkpoint. Local data kept.')
  const manifest = decodeManifest(raw)
  const seen = new Set(manifest.seen)
  const baseline = readHashes(manifest.tracks)
  const pending: Record<PersonalSyncKind, Map<string, string>> = {
    track: readHashes(manifest.pendingWrites?.track ?? manifest.pendingTracks),
    score: readHashes(manifest.pendingWrites?.score),
    ghost: readHashes(manifest.pendingWrites?.ghost),
  }
  const reconciled: Record<PersonalSyncKind, Map<string, string>> = {
    track: readHashes(manifest.reconciled?.track), score: readHashes(manifest.reconciled?.score),
    ghost: readHashes(manifest.reconciled?.ghost),
  }
  const protectedVersions = readProtectedVersions(manifest.protectedLegacyVersions)
  diagnostics.manifestSeen = seen.size
  diagnostics.reconciliationProofs = Object.values(reconciled).reduce((count, proofs) => count + proofs.size, 0)
  const checkpoint = () => {
    check()
    if (!storage.set(key, JSON.stringify({ seen: [...seen].slice(-10000), tracks: Object.fromEntries(baseline), pendingTracks: Object.fromEntries(pending.track), pendingWrites: { track: Object.fromEntries(pending.track), score: Object.fromEntries(pending.score), ghost: Object.fromEntries(pending.ghost) },
      reconciled: { track: Object.fromEntries(reconciled.track), score: Object.fromEntries(reconciled.score), ghost: Object.fromEntries(reconciled.ghost) },
      protectedLegacyVersions: [...protectedVersions] }))) {
      throw new Error('Could not save sync checkpoint.')
    }
    diagnostics.checkpointWrites++
  }
  const reconcilePending = (kind: PersonalSyncKind, latest: Map<string, PersonalSyncItem>): void => {
    // Reconcile the authoritative latest version before considering another write.
    // A historical hash is not proof that the current cloud snapshot matches.
    for (const [itemKey, hash] of pending[kind]) {
      if (latest.get(itemKey)?.hash === hash) {
        if (kind === 'track') baseline.set(itemKey, hash)
        pending[kind].delete(itemKey)
        checkpoint()
      }
    }
  }
  return { seen, baseline, pending, reconciled, protectedVersions, checkpoint, reconcilePending }
}
