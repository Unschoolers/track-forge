import {
  aggregateChampionship, CHAMPIONSHIP_BOARD_LIMIT, rankFrozenFinish, SEASON_CHAMPIONSHIP,
  type ChampionshipCup, type ChampionshipEntry, type ChampionshipStandings,
} from '../../../../src/domain/race/seasonChampionship.js'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import type { SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'
import { PODIUM_SETTLEMENT_GRACE_MS, validCupName } from '../../../../src/domain/race/cupLeaderboard.js'
import { cupDisplayTitle, isVerifiedCup, type WeeklyCupConfiguration } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { MAX_FROZEN_CUP_TIMES } from '../../../../src/domain/race/cupLifecycle.js'
import { cosmosPublicContentSafety } from '../moderation/publicContentSafety.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { verifiedCupScoreAddress } from './cupBoardIdentity.js'
import { cupIdentityHidden, type CupContent } from './cupContentSafety.js'
import { createCupRepository, type CupRepository } from './cupPartitionRepository.js'
import { partitionSelection } from './cupPartitionParticipant.js'
import { partitionedCupArtifactsFrozen, readPartitionedCupGate } from './cupPartitionSchedule.js'

interface SeasonScore extends CupContent {
  readonly userId: string
  readonly revision: string
  readonly leaderboardId: string
}

interface CupPlacement {
  readonly racer: string
  readonly week: number
  readonly place: number
  readonly identity: SeasonScore
}

interface CupRead {
  readonly cup: ChampionshipCup
  readonly placements: readonly CupPlacement[]
}

interface SettledCupRead {
  readonly selection: WeeklyCupConfiguration
  readonly sessionToken: string
  readonly times: readonly number[]
}

function validateScore(row: SeasonScore, selection: WeeklyCupConfiguration): void {
  if (row.kind !== 'casual-cup-best' || row.revision !== selection.revision ||
      !isPlayerId(row.userId) || !validCupName(row.name)) throw new Error('Invalid championship score.')
  const address = verifiedCupScoreAddress(row.userId, selection.snapshot.week)
  if (row.id !== address.id || row.leaderboardId !== address.leaderboardId) throw new Error('Invalid championship score identity.')
}

async function scoredPlacements(repository: CupRepository, read: SettledCupRead): Promise<readonly CupPlacement[]> {
  const { selection, sessionToken, times } = read
  if (!times.length) return []
  const paid = SEASON_CHAMPIONSHIP.points.length
  const cutoff = times[Math.min(paid, times.length) - 1]
  const rows = await repository.query<SeasonScore>({
    query: `SELECT TOP ${MAX_FROZEN_CUP_TIMES + 1} c.id,c.leaderboardId,c.kind,c.revision,c.userId,c.name,c.moderated,c.creatorKey,c.timeMs FROM c WHERE c.kind = @kind AND c.revision = @revision AND c.car = @car AND c.timeMs <= @time`,
    parameters: [{ name: '@kind', value: 'casual-cup-best' }, { name: '@revision', value: selection.revision },
      { name: '@car', value: selection.snapshot.car }, { name: '@time', value: cutoff }],
  }, { sessionToken })
  if (rows.length > times.length) throw new Error('Championship scores exceed frozen Cup standings.')
  return rows.map(row => {
    validateScore(row, selection)
    return { racer: row.userId, week: selection.snapshot.week, place: rankFrozenFinish(times, row.timeMs), identity: row }
  })
}

async function readEligibleCup(config: ApiConfig, week: number, now: number): Promise<CupRead> {
  const repository = createCupRepository(config, week)
  const gate = await readPartitionedCupGate(repository, week)
  if (!gate || now < gate.document.effectiveWindow.startsAt) return { cup: { week, status: 'scheduled' }, placements: [] }
  const { state, effectiveWindow } = gate.document
  const { endsAt } = effectiveWindow
  const selection = await partitionSelection(repository, gate)
  if (!isVerifiedCup(selection.snapshot)) throw new Error('Championship Cup must be server-verified.')
  const details = { week, title: cupDisplayTitle(selection), endsAt }
  if (now < endsAt) return { cup: { ...details, status: 'open' }, placements: [] }
  const times = state.finalization?.frozenTimes
  if (now < endsAt + PODIUM_SETTLEMENT_GRACE_MS || times === undefined || !partitionedCupArtifactsFrozen(gate.document))
    return { cup: { ...details, status: 'settling' }, placements: [] }
  const placements = await scoredPlacements(repository, { selection, sessionToken: gate.sessionToken, times })
  return { cup: { ...details, status: 'settled' }, placements }
}

function groupIdentities(placements: readonly CupPlacement[]): Map<string, SeasonScore[]> {
  const grouped = new Map<string, SeasonScore[]>()
  for (const { racer, identity } of placements) {
    const group = grouped.get(racer) ?? []
    group.push(identity)
    grouped.set(racer, group)
  }
  return grouped
}

async function visibleIdentities(config: ApiConfig, viewer: string, identities: readonly SeasonScore[]) {
  if (!identities.length) return () => false
  const safety = cosmosPublicContentSafety(config)
  const keys = [...new Set(identities.flatMap(row => row.creatorKey ? [row.creatorKey] : []))]
  const [blocks, suspended] = await Promise.all([safety.blocked(viewer), safety.suspendedAmong(keys)])
  const blocked = new Set(blocks.map(creator => creator.key))
  return (row: SeasonScore) => cupIdentityHidden(row, blocked, suspended)
}

async function publicStandings(config: ApiConfig, viewer: string, placements: readonly CupPlacement[], roster: SeasonDefinition | typeof SEASON_CHAMPIONSHIP) {
  const scores = aggregateChampionship(placements, roster)
  const top = scores.slice(0, CHAMPIONSHIP_BOARD_LIMIT)
  const mine = scores.find(score => score.racer === viewer)
  const groups = groupIdentities(placements)
  const visible = [...top, ...(mine ? [mine] : [])]
  const hidden = await visibleIdentities(config, viewer, visible.flatMap(score => groups.get(score.racer) ?? []))
  const entry = ({ racer, ...score }: (typeof scores)[number]): ChampionshipEntry => {
    const identities = groups.get(racer) ?? []
    const latest = identities.at(-1)
    if (!latest) throw new Error('Missing championship score identity.')
    return { ...score, name: identities.some(hidden) ? 'Hidden racer' : latest.name, mine: racer === viewer }
  }
  return { entries: top.map(entry), mine: mine ? entry(mine) : null }
}

export async function readSeasonChampionship(config: ApiConfig, viewer: string, now: number,
  season: SeasonDefinition | typeof SEASON_CHAMPIONSHIP = SEASON_CHAMPIONSHIP): Promise<ChampionshipStandings> {
  const { id: seasonId, weeks, startsAt } = season
  const reads = await Promise.all(weeks.map(week => now >= startsAt
    ? readEligibleCup(config, week, now) : { cup: { week, status: 'scheduled' as const }, placements: [] }))
  const cups = reads.map(read => read.cup)
  const standings = await publicStandings(config, viewer, reads.flatMap(read => read.placements), season)
  return { seasonId, cups, ...standings, final: cups.every(cup => cup.status === 'settled') }
}
