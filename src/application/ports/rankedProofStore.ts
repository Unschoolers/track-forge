import type { RankedRaceSession } from '@/application/progression/rankedRaceTransport'
import type { ReplayControl } from '@/domain/race/replayContract'

export interface PendingRankedProof {
  readonly owner: string
  readonly scope: 'public' | 'owned'
  readonly session: RankedRaceSession
  readonly controls: readonly ReplayControl[]
}

/** Device-local retry data. Authentication belongs to the current cloud session. */
export interface RankedProofStore {
  save(proof: PendingRankedProof): Promise<void>
  list(owner: string): Promise<readonly PendingRankedProof[]>
  remove(proof: PendingRankedProof): Promise<void>
}
