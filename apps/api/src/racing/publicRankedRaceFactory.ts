import type { ApiConfig } from '../infrastructure/config.js'
import { PublicRankedRace } from './publicRankedRace.js'
import { raceProofSessions } from './raceProofLedgerStorage.js'
import { commitPublicVerifiedRaceRecord, requirePublicRaceRevision } from './raceRecordStorage.js'
import { raceVerifier } from '../verification/raceVerifier.js'

/** Ranked proof verification uses the shared server-side verifier port. */
export function publicRankedRace(config: ApiConfig): PublicRankedRace {
  return new PublicRankedRace({
    sessions: raceProofSessions(config),
    authorize: (userId, trackId, revision) => requirePublicRaceRevision(config, userId, trackId, revision),
    workers: raceVerifier,
    commit: (result, now) => commitPublicVerifiedRaceRecord(config, result, now),
    now: Date.now,
  })
}
