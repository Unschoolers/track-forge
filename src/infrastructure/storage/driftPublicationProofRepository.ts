import type { DriftPublicationProofStore } from '@/application/ports/driftPublicationProofStore'
import { readStorageValue, type KeyValueStore } from '@/application/ports/storage'
import type { Track, TrackId } from '@/domain/model'
import { decodeDriftPublicationProof, type DriftPublicationProof } from '@/domain/race/driftPublicationProof'
import { MAX_REPLAY_BYTES } from '@/domain/race/replayContract'
import { courseIdentity } from '@/domain/track/courseIdentity'
import { driftOwnerKey } from './storageKeys'

const MAX_TRACK_ID_CHARS = 256
const STORED_PROOF_OVERHEAD = 256

function keyFor(owner: string, id: TrackId): string {
  if (id.length > MAX_TRACK_ID_CHARS) throw new TypeError('Drift course ID is too long.')
  return `${driftOwnerKey('driftPublicationProofs', owner)}:${encodeURIComponent(id)}`
}

function decodeStoredProof(value: unknown, identity: string): DriftPublicationProof | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid saved Drift run.')
  const row = value as Record<string, unknown>
  if (typeof row.identity !== 'string') throw new Error('Invalid saved Drift run.')
  if (row.identity !== identity) return undefined
  const proof = decodeDriftPublicationProof(row.proof)
  if (!proof) throw new Error('Invalid saved Drift run.')
  return proof
}

/** One bounded local tape per owner and course. A new finish replaces the previous tape. */
export class BrowserDriftPublicationProofRepository implements DriftPublicationProofStore {
  constructor(private readonly storage: KeyValueStore) {}

  load(owner: string, track: Track): DriftPublicationProof | undefined {
    if (!track.drift) return undefined
    const raw = readStorageValue(this.storage, keyFor(owner, track.id))
    if (raw === null) return undefined
    if (raw === undefined || raw.length > MAX_REPLAY_BYTES + STORED_PROOF_OVERHEAD) throw new Error('Could not read saved Drift run.')
    return decodeStoredProof(JSON.parse(raw) as unknown, courseIdentity(track))
  }

  save(owner: string, track: Track, proof: DriftPublicationProof): void {
    if (!track.drift) throw new Error('A saved Drift course is required.')
    const encoded = JSON.stringify({ identity: courseIdentity(track), proof })
    if (encoded.length > MAX_REPLAY_BYTES + STORED_PROOF_OVERHEAD || !this.storage.set(keyFor(owner, track.id), encoded)) {
      throw new Error('Could not save Drift run on this device.')
    }
  }

  remove(owner: string, id: TrackId): void {
    if (!this.storage.remove(keyFor(owner, id))) throw new Error('Could not remove saved Drift run.')
  }
}
