import { isCarId, type CarId } from '../../../../../src/domain/carId.js'
import { MAX_HISTORY_RACES } from '../../../../../src/domain/progression/progressionHistory.js'
import type { ArcadeScore } from '../../../../../src/domain/playground/arcade.js'
import { createPlayerTuning, type PlayerTuning } from '../../../../../src/domain/race/playerTuningContract.js'
import { isWeeklyCupId } from '../../../../../src/domain/race/cupLeaderboard.js'
import { cupProofJobId, type CupProofAdmissionJob } from '../../cups/cupProofAdmissionStore.js'
import { validCupRoundReceipt } from '../../cups/cupProofVerification.js'
import { cosmosContainer } from '../../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { withCosmosRetry } from '../../infrastructure/cosmosErrors.js'
import type { PlayerProgress } from '../../progression/progress.js'
import { leaderboardIdentity } from '../../racing/rankedIdentity.js'
import type { RankedRecord } from '../../racing/rankedRecordTypes.js'
import { digest, isDigest } from '../../tracks/trackBackup.js'

const SOURCE_LIMIT = 25
const SOURCE_QUERY_LIMIT = SOURCE_LIMIT + 1
export type VerifiedSource = 'drift' | 'ranked' | 'cup' | 'arcade'
type ArcadeRow = Pick<ArcadeScore, 'count' | 'timeMs' | 'distance' | 'car' | 'playerTuning'> & {
  id: string; leaderboardId: string; userId: string; updatedAt: number
}
type RankedRow = Pick<RankedRecord, 'leaderboardId' | 'userId' | 'category' | 'finishedAt' | 'timeMicros'>
type CupRow = Pick<CupProofAdmissionJob, 'id' | 'userId' | 'week' | 'receivedAt' | 'verification' | 'resolution'> & {
  session: Pick<CupProofAdmissionJob['session'], 'sessionId' | 'trackId' | 'revision' | 'setup'>
}

function readSource<T>(config: ApiConfig, owner: string, source: {
  container: 'records' | 'players'; kind: string; fields: string; time: string; filter?: string
}) {
  return withCosmosRetry(async () => {
    const { container, kind, fields, time, filter = '' } = source
    const result = await cosmosContainer(config, container).items.query<T>({
      query: `SELECT TOP ${SOURCE_QUERY_LIMIT} c.userId,${fields} FROM c WHERE c.kind = @kind AND c.userId = @owner${filter} ORDER BY ${time} DESC`,
      parameters: [{ name: '@kind', value: kind }, { name: '@owner', value: owner }],
    }, { maxItemCount: SOURCE_QUERY_LIMIT, ...(container === 'players' ? { partitionKey: owner } : {}) }).fetchAll()
    return { rows: result.resources.slice(0, SOURCE_LIMIT), more: result.resources.length > SOURCE_LIMIT }
  })
}

const RANKED = { container: 'records', kind: 'verified-best', fields: 'c.leaderboardId,c.category,c.finishedAt,c.timeMicros', time: 'c.finishedAt' } as const
const ARCADE = { container: 'records', kind: 'arcade-best',
  fields: 'c.id,c.leaderboardId,c.car,c.timeMs,c.count,c.distance,c.updatedAt,c.playerTuning', time: 'c.updatedAt' } as const
const CUP = { container: 'players', kind: 'official-cup-proof',
  fields: 'c.id,c.week,c.session,c.receivedAt,c.verification,c.resolution', time: 'c.receivedAt',
  filter: ' AND c.verification.kind = "verified"' } as const

function nonnegative(value: number) { return Number.isFinite(value) && value >= 0 }

function rankedRow(row: RankedRow, owner: string) {
  const { category, leaderboardId, finishedAt, timeMicros } = row
  if (row.userId !== owner || leaderboardIdentity(category) !== leaderboardId ||
      !nonnegative(finishedAt) || !nonnegative(timeMicros) || timeMicros === 0) throw new Error('Invalid ranked evidence.')
  const { trackId, revision, mode, car, build } = category
  return { at: finishedAt, trackId, revision, mode, car, build, timeMicros }
}

function arcadeRow(row: ArcadeRow, owner: string) {
  const { leaderboardId, car, timeMs, count, distance, updatedAt } = row
  if (row.userId !== owner || row.id !== digest(owner) || !isDigest(leaderboardId) || !isCarId(car) ||
      ![timeMs, count, distance, updatedAt].every(nonnegative)) throw new Error('Invalid Arcade evidence.')
  return { at: updatedAt, board: leaderboardId, car, timeMs, count, distance }
}

function cupRow(row: CupRow, owner: string) {
  const { verification, session, receivedAt, week } = row
  const round = session.setup.cup?.roundIndex
  if (row.userId !== owner || row.id !== cupProofJobId(owner, session.sessionId) || !isWeeklyCupId(week) ||
      round === undefined || !isCarId(session.setup.car) || !nonnegative(receivedAt)) throw new Error('Invalid Cup evidence identity.')
  const { timeMicros, driftPoints } = verifiedCupReceipt(verification)
  return { at: receivedAt, trackId: session.trackId, revision: session.revision, car: session.setup.car,
    week, round, timeMicros, ...(driftPoints === undefined ? {} : { driftPoints }), projected: row.resolution?.kind === 'projected' }
}

function verifiedCupReceipt(verification: CupRow['verification']) {
  if (verification?.kind !== 'verified' || !validCupRoundReceipt(verification.receipt)) throw new Error('Invalid verified Cup evidence.')
  return verification.receipt
}

export async function verifiedRaceEvidence(config: ApiConfig, owner: string, progress: PlayerProgress, source: VerifiedSource) {
  switch (source) {
    case 'drift': {
      const rows = (progress.soloDrift?.receipts ?? []).slice(0, MAX_HISTORY_RACES)
        .map(({ result: { course, raceId, car, score, newStars, xp } }) => ({ course, raceId, car, score, newStars, xp }))
      return { source, rows, limit: MAX_HISTORY_RACES, more: false }
    }
    case 'ranked': {
      const { rows, more } = await readSource<RankedRow>(config, owner, RANKED)
      return { source, rows: rows.map(row => rankedRow(row, owner)), limit: SOURCE_LIMIT, more }
    }
    case 'cup': {
      const { rows, more } = await readSource<CupRow>(config, owner, CUP)
      return { source, rows: rows.map(row => cupRow(row, owner)), limit: SOURCE_LIMIT, more }
    }
    case 'arcade': {
      const { rows, more } = await readSource<ArcadeRow>(config, owner, ARCADE)
      return { source, rows: rows.map(row => arcadeRow(row, owner)), limit: SOURCE_LIMIT, more }
    }
  }
}

type RecordedBuild = { car: CarId; at: number; source: 'cup' | 'arcade'; tuning: PlayerTuning }

function addBuild(rows: RecordedBuild[], source: RecordedBuild['source'], car: CarId, at: number, tuning: unknown) {
  if (tuning === undefined) return
  rows.push({ car, at, source, tuning: createPlayerTuning(tuning) })
}

export async function recordedBuilds(config: ApiConfig, owner: string) {
  const [arcade, cup] = await Promise.all([
    readSource<ArcadeRow>(config, owner, { ...ARCADE, filter: ' AND IS_DEFINED(c.playerTuning)' }),
    readSource<CupRow>(config, owner, { ...CUP, filter: `${CUP.filter} AND IS_DEFINED(c.session.setup.playerTuning)` }),
  ])
  const rows: RecordedBuild[] = []
  for (const record of arcade.rows) {
    const { car, at } = arcadeRow(record, owner)
    addBuild(rows, 'arcade', car, at, record.playerTuning)
  }
  for (const record of cup.rows) {
    const { car, at } = cupRow(record, owner)
    addBuild(rows, 'cup', car, at, record.session.setup.playerTuning)
  }
  rows.sort((a, b) => b.at - a.at)
  const seen = new Set<CarId>()
  return { rows: rows.filter(({ car }) => {
    if (seen.has(car)) return false
    seen.add(car)
    return true
  }), limit: SOURCE_LIMIT }
}
