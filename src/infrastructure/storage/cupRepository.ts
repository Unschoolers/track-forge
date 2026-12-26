import { isPlayerId } from '../../domain/progression/playerIdentity'
import { decodeWeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { decodeFixedLeaderGhost, decodeFixedRoundGhost, decodeWeeklyLeaderGhost, decodeWeeklyRoundGhost, MAX_WEEKLY_GHOST_JSON } from '@/domain/race/weeklyCupGhost'
import type { CupStore, KeyValueStore } from '@/application/ports/storage'
import { cupRoundCount, cupTrackIds, cupWeeklyResolver, completedCupSubmission, cupPublicationKey, DEFAULT_CUP_TRACK_IDS, validCupLineup, type CircuitCup, type CupProgress } from '@/application/race/circuitCup'
import { isCarId, isDifficultyId } from '@/domain/model'
import { CUP_POINTS, isSoloFixedCupBoard, matchesWeeklyCup, SOLO_CUP_DIFFICULTY, soloFixedCupBoardFor, type SoloFixedCupBoard } from '@/domain/race/cupLeaderboard'

const KEY = 'trackforge-cup-v1'
const RETIRED_OFFICIAL_TRACKS = new Set([
  'official-meadow', 'official-hairpin', 'official-frost',
  'official-bridge', 'official-quarry', 'official-switchback',
  'official-city-sprint', 'official-desert-sweep', 'official-toy-box',
])
function includesRetired(ids: readonly string[]): boolean {
  return ids.some(id => RETIRED_OFFICIAL_TRACKS.has(id))
}
function migratedLineup(value: unknown): readonly string[] {
  if (!validCupLineup(value)) return [...DEFAULT_CUP_TRACK_IDS]
  const retained = value.filter(id => !RETIRED_OFFICIAL_TRACKS.has(id))
  return value.length > 0 && retained.length === 0
    ? [...DEFAULT_CUP_TRACK_IDS]
    : retained
}

function validStoredFixedCupGhosts(cup: CircuitCup, board: SoloFixedCupBoard): boolean {
  if (cup.leaderGhost !== null && !decodeFixedLeaderGhost(cup.leaderGhost, board)) return false
  const ghosts = cup.roundGhosts
  if (ghosts === undefined) return true
  return Array.isArray(ghosts) && ghosts.length === cup.rounds.length &&
    ghosts.every((ghost, index) => ghost === null || Boolean(decodeFixedRoundGhost(ghost, board, index, cup.car, cup.rounds[index]?.[0]?.finishTimeMs))) &&
    JSON.stringify(ghosts).length <= MAX_WEEKLY_GHOST_JSON
}

function validStoredFixedCup(cup: CircuitCup, board: SoloFixedCupBoard): boolean {
  return cup.solo === true && cup.weeklyId === undefined && cup.showBestGhost === undefined && cup.difficulty === SOLO_CUP_DIFFICULTY &&
    cup.trackIds !== undefined && soloFixedCupBoardFor(cup.trackIds) === board &&
    cup.rounds.every(round => round.length === 1 && round[0]?.points === CUP_POINTS[0] && round[0].finishTimeMs !== undefined) &&
    validStoredFixedCupGhosts(cup, board)
}

function validStoredSoloCup(cup: CircuitCup): boolean {
  if (cup.fixedBoard !== undefined) return isSoloFixedCupBoard(cup.fixedBoard) && validStoredFixedCup(cup, cup.fixedBoard)
  return cup.solo === true ? validStoredWeeklySoloCup(cup) : cup.solo === undefined && cup.showBestGhost === undefined &&
    cup.leaderGhost === undefined && cup.roundGhosts === undefined
}

function validStoredWeeklySoloCup(cup: CircuitCup): boolean {
  const week = cup.weeklyId
  if (week === undefined || cup.car !== cupWeeklyResolver(cup)(week).car || cup.difficulty !== SOLO_CUP_DIFFICULTY ||
      !cup.rounds.every(round => round.length === 1)) return false
  if (cup.showBestGhost !== undefined && cup.showBestGhost !== true) return false
  return validStoredWeeklyGhosts(cup, week)
}

function validStoredWeeklyGhosts(cup: CircuitCup, week: number): boolean {
  if (cup.leaderGhost !== undefined && cup.leaderGhost !== null && !decodeWeeklyLeaderGhost(cup.leaderGhost, week, cupWeeklyResolver(cup))) return false
  if (cup.roundGhosts === undefined) return true
  return Array.isArray(cup.roundGhosts) && cup.roundGhosts.length === cup.rounds.length &&
    cup.roundGhosts.every((ghost, index) => ghost === null || Boolean(decodeWeeklyRoundGhost(ghost, week, index, cup.rounds[index]?.find(driver => driver.id === 'player')?.finishTimeMs, cupWeeklyResolver(cup))))
}

function validOwner(value: unknown): boolean {
  return isPlayerId(value)
}
function validOptionalOwner(value: unknown): boolean {
  return value === undefined || validOwner(value)
}
function validStoredRound(round: CircuitCup['rounds'][number]): boolean {
  return Array.isArray(round) && round.length > 0 && round.length <= 4 &&
    round.every(driver => driver && typeof driver.id === 'string' &&
      typeof driver.label === 'string' && [0, 2, 4, 6, 10].includes(driver.points) &&
      (driver.finishTimeMs === undefined || (Number.isSafeInteger(driver.finishTimeMs) && driver.finishTimeMs > 0))) &&
    new Set(round.map(driver => driver.id)).size === round.length &&
    round.some(driver => driver.id === 'player')
}

function validWeeklyConfiguration(cup: CircuitCup): boolean {
  if (cup.weeklyConfiguration === undefined) return true
  const config = decodeWeeklyCupConfiguration(cup.weeklyConfiguration)
  return Boolean(config && cup.solo === true && config.snapshot.week === cup.weeklyId && config.revision === cup.weeklyRevision)
}

function validWeeklyRevision(cup: CircuitCup): boolean {
  return cup.weeklyRevision === undefined || (cup.solo === true && cup.weeklyId !== undefined &&
    typeof cup.weeklyRevision === 'string' && /^[a-f0-9]{64}$/.test(cup.weeklyRevision))
}

function validCupSchedule(cup: CircuitCup): boolean {
  if (!validWeeklyConfiguration(cup) || !validWeeklyRevision(cup)) return false
  if (cup.trackIds !== undefined && (!validCupLineup(cup.trackIds) || cup.trackIds.length === 0)) return false
  if (cup.weeklyId !== undefined && (!cup.trackIds || !matchesWeeklyCup(cup.weeklyId, cup.trackIds, cupWeeklyResolver(cup)))) return false
  if (cup.rewardOwner !== undefined && (cup.weeklyId === undefined || !validOwner(cup.rewardOwner))) return false
  return cup.completedAt === undefined || (cup.weeklyId !== undefined && Number.isSafeInteger(cup.completedAt) && cup.completedAt >= 0)
}

function validCup(value: unknown): value is CircuitCup {
  if (!value || typeof value !== 'object') return false
  const cup = value as CircuitCup
  return isCarId(cup.car) && isDifficultyId(cup.difficulty) &&
    validCupSchedule(cup) && validOptionalOwner(cup.publicationOwner) && validStoredCupRounds(cup) && validStoredSoloCup(cup)
}

function validStoredCupRounds(cup: CircuitCup): boolean {
  return Number.isInteger(cup.index) && cup.index >= 0 && cup.index < cupRoundCount(cup) &&
    Array.isArray(cup.rounds) &&
    (cup.rounds.length === cup.index || cup.rounds.length === cup.index + 1) &&
    cup.rounds.every(validStoredRound)
}
function emptyCupProgress(): CupProgress {
  return { checkpoint: null, bestPlacement: null, lineup: [...DEFAULT_CUP_TRACK_IDS] }
}
function completedStoredCup(value: unknown): value is CircuitCup {
  return validCup(value) && Boolean(completedCupSubmission(value))
}
function pendingCupPublications(raw: unknown, last: CircuitCup | undefined, published: boolean): CircuitCup[] | undefined {
  if (Array.isArray(raw)) return [...new Map(raw.filter(completedStoredCup).map(cup => [cupPublicationKey(cup), cup])).values()]
  return last && !published ? [last] : undefined
}
export class BrowserCupRepository implements CupStore {
  constructor(private readonly storage: KeyValueStore) {}
  load(): CupProgress {
    try {
      const data = JSON.parse(this.storage.get(KEY) ?? 'null')
      if (data?.version !== 1 && data?.version !== 2) {
        return emptyCupProgress()
      }
      const bestPlacement = Number.isInteger(data.bestPlacement) &&
        data.bestPlacement >= 1 && data.bestPlacement <= 4 ? data.bestPlacement : null
      const checkpoint = validCup(data.checkpoint) ? data.checkpoint : null
      // Version 1 implicitly referred to the retired four-track Cup.
      // Explicitly authored, non-retired user lineups are still resumable.
      const safeCheckpoint = checkpoint &&
        (data.version === 2 || checkpoint.trackIds !== undefined) &&
        !includesRetired(cupTrackIds(checkpoint)) ? checkpoint : null
      const lastCompleted = completedStoredCup(data.lastCompleted) ? data.lastCompleted : undefined
      // Keep malformed entries isolated from the active checkpoint; validate before accepting any publication.
      const published = data.lastCompletedPublished === true
      const pending = pendingCupPublications(data.pendingPublications, lastCompleted, published)
      // Never truncate valid pending entries from an older or newer save. The writer enforces the limit.
      return { checkpoint: safeCheckpoint, bestPlacement, lineup: migratedLineup(data.lineup),
        ...(lastCompleted ? { lastCompleted, ...(published ? { lastCompletedPublished: true } : {}) } : {}),
        ...(pending ? { pendingPublications: pending } : {}) }
    } catch { return emptyCupProgress() }
  }
  save(progress: CupProgress): boolean { return this.storage.set(KEY, JSON.stringify({ version: 2, ...progress })) }
}
