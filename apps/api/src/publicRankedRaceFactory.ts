import type { ApiConfig } from './config.js'
import { PublicRankedRace } from './publicRankedRace.js'
import { raceProofSessions } from './raceProofLedgerStorage.js'
import { commitPublicVerifiedRaceRecord, requirePublicRaceRevision } from './raceRecordStorage.js'
import { replayWorkers } from './replayWorker.js'

/** Deliberately not registered as an HTTP handler until client parity and
 * production load/safety gates have been met. */
export function publicRankedRace(config: ApiConfig): PublicRankedRace {
  return new PublicRankedRace({
    sessions: raceProofSessions(config),
    authorize: (userId, trackId, revision) => requirePublicRaceRevision(config, userId, trackId, revision),
    workers: replayWorkers,
    commit: (result, now) => commitPublicVerifiedRaceRecord(config, result, now),
    now: Date.now,
  })
}
