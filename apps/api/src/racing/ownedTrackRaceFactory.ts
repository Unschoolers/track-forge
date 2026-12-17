import type { ApiConfig } from '../infrastructure/config.js'
import { PublicRankedRace } from './publicRankedRace.js'
import { raceProofSessions } from './raceProofLedgerStorage.js'
import { commitOwnedVerifiedRaceRecord, requireOwnedRaceRevision } from './raceRecordStorage.js'
import { raceVerifier } from '../verification/raceVerifier.js'
import { configuredGhostSigner } from '../verification/verifiedGhostCertificate.js'

/** Sharing proofs do not depend on the public ranked rollout switch. The
 * same quota ledger, proof engine and bounded worker admission protect both routes. */
export function ownedTrackRace(config: ApiConfig): PublicRankedRace {
  configuredGhostSigner()
  return new PublicRankedRace({
    sessions: raceProofSessions(config),
    authorize: (userId, trackId, revision) => requireOwnedRaceRevision(config, userId, trackId, revision),
    workers: raceVerifier,
    commit: (result, now) => commitOwnedVerifiedRaceRecord(config, result, now),
    now: Date.now,
  })
}
