import type { Track, TrackId } from '@/domain/model'
import type { DriftPublicationProof } from '@/domain/race/driftPublicationProof'

export interface DriftPublicationProofStore {
  load(owner: string, track: Track): DriftPublicationProof | undefined
  save(owner: string, track: Track, proof: DriftPublicationProof): void
  remove(owner: string, trackId: TrackId): void
}
