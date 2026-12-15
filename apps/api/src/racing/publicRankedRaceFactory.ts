import type { ApiConfig } from '../infrastructure/config.js'
import { PublicRankedRace } from './publicRankedRace.js'
import { raceProofSessions } from './raceProofLedgerStorage.js'
import { commitPublicVerifiedRaceRecord, requirePublicRaceRevision } from './raceRecordStorage.js'
import { remoteVerifier } from '../verification/remoteVerifier.js'

/** Ranked proof verification is always remote; missing service configuration fails closed. */
export function publicRankedRace(config: ApiConfig): PublicRankedRace {
  return new PublicRankedRace({
    sessions: raceProofSessions(config),
    authorize: (userId, trackId, revision) => requirePublicRaceRevision(config, userId, trackId, revision),
    workers: remoteVerifier,
    commit: (result, now) => commitPublicVerifiedRaceRecord(config, result, now),
    now: Date.now,
  })
}
