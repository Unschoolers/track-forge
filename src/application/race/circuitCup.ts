import { validCupLineup } from '@/domain/race/cupLineup'
export { MAX_CUP_ROUNDS, validCupLineup, moveCupTrack, removeCupTrack } from '@/domain/race/cupLineup'
import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import type { WeeklyLeaderGhost, WeeklyRoundGhost } from '@/domain/race/weeklyCupGhost'
import type { CarId, DifficultyId } from '@/domain/model'
import { CUP_BOARDS, CUP_POINTS, SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, cupBoardFor, decodeCupSubmission, isWeeklyCupId, matchesWeeklyCup, soloFixedCupBoardFor, weeklyCup, weeklyCupId, type CupBoard, type CupSubmission, type SoloFixedCupBoard } from '@/domain/race/cupLeaderboard'
import type { RaceSetup, RaceStanding } from '@/application/race/raceSessionTypes'
import { OFFICIAL_CIRCUITS } from '@/domain/track/officialCircuits'
import { randomGridPositions } from '@/domain/race/startGrid'

export const CUP_CIRCUITS = [...OFFICIAL_CIRCUITS]

export interface CupDriver { readonly id: string; readonly label: string; readonly points: number; readonly finishTimeMs?: number }
export interface CircuitCup {
  readonly car: CarId
  readonly difficulty: DifficultyId
  readonly index: number
  readonly rounds: readonly (readonly CupDriver[])[]
  /** Frozen on starting a cup; legacy four-round cups omit this field. */
  readonly trackIds?: readonly string[]
  readonly fixedBoard?: SoloFixedCupBoard
  readonly weeklyId?: number
  /** Exact configuration observed before starting an online solo Cup. */
  readonly weeklyRevision?: string

  readonly weeklyConfiguration?: WeeklyCupConfiguration

  /** Frozen time-trial ruleset; absent on legacy and custom AI checkpoints. */
  readonly solo?: true
  readonly showBestGhost?: true // Legacy checkpoint only.
  readonly leaderGhost?: WeeklyLeaderGhost | null
  readonly roundGhosts?: readonly (WeeklyRoundGhost | null)[]
  readonly rewardOwner?: string
  /** Account frozen at start (or first explicit publication for legacy/guest Cups). */
  readonly publicationOwner?: string
  readonly completedAt?: number
}
export const DEFAULT_CUP_TRACK_IDS = CUP_CIRCUITS.map(({ track }) => track.id)
/** A short, authored progression that leaves the legacy/default lineup intact. */
export const CURATED_CUP_ROUNDS = [
  { trackId: 'official-playroom-clover', focus: 'Tight cloverleaf turns' },
  { trackId: 'official-harbor-grid', focus: 'Fast straights and late braking' },
  { trackId: 'official-rally-finale', focus: 'Gravel sweeps and a paved sprint to the finish' },
] as const
export const CURATED_CUP_TRACK_IDS = CURATED_CUP_ROUNDS.map(({ trackId }) => trackId)

export type CupMenuView = 'classic' | 'curated' | 'custom' | 'weekly' | 'leaderboard' | 'nearby' | 'completed' | 'practice' | 'championship'

export function fixedCupBoardForView(view: CupMenuView | undefined): SoloFixedCupBoard | undefined {
  if (view === 'classic') return 'classic-v2'
  if (view === 'curated') return 'curated-v2'
}

/** Browsing a preset must not replace the player's editable lineup. */
export function cupLineupForView(view: CupMenuView | undefined, lineup: readonly string[]): readonly string[] {
  const board = fixedCupBoardForView(view)
  return board ? CUP_BOARDS[board] : lineup
}
export function cupTrackIds(cup: CircuitCup): readonly string[] {
  return cup.trackIds ?? DEFAULT_CUP_TRACK_IDS
}
export function cupWeeklyResolver(cup: CircuitCup): typeof weeklyCup {
  return week => {
    if (!cup.weeklyConfiguration) return weeklyCup(week)
    if (cup.weeklyConfiguration.snapshot.week !== week) throw new Error('Cup checkpoint week changed.')
    return cup.weeklyConfiguration.snapshot
  }
}
export function cupRoundCount(cup: CircuitCup): number { return cupTrackIds(cup).length }

export function cupDisplayName(ids: readonly string[], week?: number): string {
  if (week !== undefined) return isWeeklyCupId(week) ? weeklyCup(week).title : 'Weekly World Cup'
  const board = cupBoardFor(ids)
  return board === 'classic-v1' ? 'Classic Cup' : board === 'curated-v1' ? 'Curated Cup' : 'Custom Cup'
}

/** A completed checkpoint remains recoverable in the Cup hub, not a home rematch prompt. */
export function unfinishedCup(cup: CircuitCup | null | undefined): CircuitCup | undefined {
  if (!cup || cup.rounds.length >= cupRoundCount(cup)) return undefined
  if (!cupPublicationOpen(cup)) return undefined
  if (cup.solo && !cup.fixedBoard && (cup.weeklyId === undefined || !isWeeklyCupId(cup.weeklyId) ||
      cup.car !== cupWeeklyResolver(cup)(cup.weeklyId).car || cup.leaderGhost === undefined)) return undefined
  return cup
}
export interface CupProgress {
  readonly checkpoint: CircuitCup | null
  readonly bestPlacement: number | null
  /** Most recent publishable completion, retained independently of the active checkpoint. */
  readonly lastCompleted?: CircuitCup
  readonly lastCompletedPublished?: boolean
  /** Independent durable outbox; entries are removed only after acknowledged publication or explicit discard. */
  readonly pendingPublications?: readonly CircuitCup[]
  /** The single most recently built lineup, not a library of saved cups. */
  readonly lineup?: readonly string[]
}
export function createCup(car: CarId = 'blue', difficulty: DifficultyId = 'normal', trackIds: readonly string[] = DEFAULT_CUP_TRACK_IDS, owner?: string): CircuitCup {
  if (!validCupLineup(trackIds) || !trackIds.length) throw new Error('A cup needs 1–12 tracks.')
  return { car, difficulty, index: 0, rounds: [], trackIds: [...trackIds], ...(owner ? { publicationOwner: owner } : {}) }
}

export function createSoloFixedCup(board: SoloFixedCupBoard, car: CarId, owner?: string): CircuitCup {
  return { ...createCup(car, SOLO_CUP_DIFFICULTY, CUP_BOARDS[board], owner), fixedBoard: board, solo: true, leaderGhost: null }
}

export function createWeeklyCup(car: CarId, difficulty: DifficultyId, week: number, owner?: string): CircuitCup {
  return { ...createCup(car, difficulty, weeklyCup(week).trackIds), weeklyId: week, ...(owner ? { rewardOwner: owner } : {}) }
}
export function createSoloWeeklyCup(week: number, owner?: string, showBestGhost = false): CircuitCup {
  return { ...createWeeklyCup(weeklyCup(week).car, SOLO_CUP_DIFFICULTY, week, owner), solo: true, ...(showBestGhost ? { showBestGhost: true } : {}) }
}
export function createConfiguredSoloCup(configuration: WeeklyCupConfiguration, owner: string): CircuitCup {
  const { snapshot, revision } = configuration
  return { ...createCup(snapshot.car, SOLO_CUP_DIFFICULTY, snapshot.trackIds), weeklyId: snapshot.week,
    solo: true, rewardOwner: owner, weeklyRevision: revision, weeklyConfiguration: configuration }
}

export function cupGhostSetup(cup: CircuitCup): Pick<RaceSetup, 'showBestGhost' | 'weeklyGhost' | 'weeklyGhostName'> {
  if (!cup.solo) return {}
  const leader = cup.leaderGhost
  const replay = leader?.rounds[cup.index]?.replay
  if (cup.fixedBoard && !replay) return { showBestGhost: true }
  return { weeklyGhost: replay ?? null, ...(leader ? { weeklyGhostName: leader.name } : {}) }
}

function recordedDriver(driver: RaceStanding, solo: boolean): CupDriver {
  const { id, player, car, place, finishTime } = driver
  const points = solo ? CUP_POINTS[0] : CUP_POINTS[place - 1] ?? 0
  return { id, label: player ? 'You' : car.toUpperCase(), points,
    ...(player && finishTime !== null && Number.isFinite(finishTime) && finishTime > 0
      ? { finishTimeMs: Math.round(finishTime * 1000) } : {}),
  }
}

function validSoloFinish(cup: CircuitCup, player: RaceStanding | undefined): boolean {
  return player?.car === cup.car && player.finishTime !== null && Number.isFinite(player.finishTime) && player.finishTime > 0
}

export function recordCupResult(cup: CircuitCup, standings: readonly RaceStanding[], completedAt?: number): CircuitCup {
  if (cup.rounds.length > cup.index) return cup
  const player = standings.find(driver => driver.player)
  if (cup.solo && (standings.length !== 1 || !validSoloFinish(cup, player))) return cup
  const complete = cup.weeklyId !== undefined && cup.index === cupRoundCount(cup) - 1 && player?.finishTime != null
  const round = standings.map(driver => recordedDriver(driver, Boolean(cup.solo)))
  return { ...cup, ...(complete && completedAt !== undefined ? { completedAt } : {}), rounds: [...cup.rounds, round] }
}

export function fixedCupSummary(cup: CircuitCup): CircuitCup {
  if (!cup.fixedBoard) return cup
  const { roundGhosts: _recordings, ...summary } = cup
  return { ...summary, leaderGhost: null }
}

export function queuedCupResult(cup: CircuitCup): CircuitCup {
  if (!cup.fixedBoard) return cup
  const summary = fixedCupSummary(cup)
  const recordings = cup.roundGhosts
  return recordings?.length === cup.rounds.length && recordings.every(Boolean)
    ? { ...summary, roundGhosts: recordings } : summary
}

function submissionBoard(cup: CircuitCup): CupBoard | undefined {
  const ids = cupTrackIds(cup)
  if (cup.fixedBoard) return cup.solo && cup.weeklyId === undefined && soloFixedCupBoardFor(ids) === cup.fixedBoard ? cup.fixedBoard : undefined
  if (cup.weeklyId === undefined) return cup.solo ? undefined : cupBoardFor(ids)
  if (matchesWeeklyCup(cup.weeklyId, ids, cupWeeklyResolver(cup))) return cup.solo ? SOLO_WEEKLY_BOARD : 'weekly-v1'
}

/** Legacy checkpoints without measured round times and custom lineups stay local. */
export function completedCupSubmission(cup: CircuitCup): CupSubmission | undefined {
  const board = submissionBoard(cup)
  if (cup.solo && (cup.difficulty !== SOLO_CUP_DIFFICULTY || cup.rounds.some(round => round.length !== 1 || round[0]?.id !== 'player'))) return undefined
  if (!board || cup.index !== cupRoundCount(cup) - 1 || cup.rounds.length !== cupRoundCount(cup)) return undefined
  return decodeCupSubmission({ board, car: cup.car, difficulty: cup.difficulty,
    ...(cup.weeklyId === undefined ? {} : { week: cup.weeklyId }),
    rounds: cup.rounds.map(round => {
      const player = round.find(driver => driver.id === 'player')
      return { points: player?.points, timeMs: player?.finishTimeMs }
    }),
  }, cupWeeklyResolver(cup))
}
export const MAX_PENDING_CUP_PUBLICATIONS = 64

export function cupPublicationOwner(cup: CircuitCup): string | undefined {
  return cup.rewardOwner ?? cup.publicationOwner
}

/** The server is idempotent per account/category. Identical submissions need only one pending entry. */
export function cupPublicationKey(cup: CircuitCup): string {
  return JSON.stringify([cupPublicationOwner(cup) ?? null, completedCupSubmission(cup), ...(cup.weeklyRevision ? [cup.weeklyRevision] : [])])
}

export function pendingCupPublications(progress: CupProgress | undefined): readonly CircuitCup[] {
  if (progress?.pendingPublications) return progress.pendingPublications
  // Migration of the earlier single-slot save, including an unpublished legacy result.
  const last = progress?.lastCompleted
  return last && !progress?.lastCompletedPublished && completedCupSubmission(last) ? [last] : []
}

/** Local eligibility hint; the server rechecks the active selection before publication. */
export function cupPublicationOpen(cup: CircuitCup, now = Date.now()): boolean {
  if (cup.weeklyId === undefined) return true
  const window = cup.weeklyConfiguration?.effectiveWindow ?? cup.weeklyConfiguration?.snapshot
  return window ? now >= window.startsAt && now < window.endsAt : cup.weeklyId === weeklyCupId(now)
}

export function retryCupRace(cup: CircuitCup): CircuitCup {
  const { completedAt: _completedAt, ...rest } = cup
  return { ...rest, rounds: cup.rounds.slice(0, cup.index), ...(cup.roundGhosts ? { roundGhosts: cup.roundGhosts.slice(0, cup.index) } : {}) }
}
export function cupStandings(cup: CircuitCup): CupDriver[] {
  const totals = new Map<string, CupDriver>()
  for (const round of cup.rounds) for (const driver of round) {
    const previous = totals.get(driver.id)
    totals.set(driver.id, { ...driver, points: (previous?.points ?? 0) + driver.points })
  }
  return [...totals.values()].sort((a, b) => b.points - a.points || a.id.localeCompare(b.id))
}
/** A series rewards trailing drivers with front slots; its first grid is random. */
export function cupGridPositions(cup: CircuitCup, random: () => number = Math.random): number[] {
  if (!cup.rounds.length) return randomGridPositions(4, random)
  // Vehicle array order and cup IDs remain stable even as their start pads move.
  const ids = ['player', 'ai-1', 'ai-2', 'ai-3']
  const ranked = cupStandings(cup).map((driver) => driver.id)
  const slowestFirst = [...ranked].reverse()
  const ordered = [...slowestFirst, ...ids.filter((id) => !ranked.includes(id))]
  return ids.map((id) => ordered.indexOf(id))
}

export function advanceCup(cup: CircuitCup): CircuitCup {
  return cup.rounds.length > cup.index && cup.index < cupRoundCount(cup) - 1
    ? { ...cup, index: cup.index + 1 } : cup
}
