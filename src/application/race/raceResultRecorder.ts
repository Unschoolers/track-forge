import type { PlayerTuning } from '@/domain/race/playerTuning'
import { normalizeRouteKind, type Track } from '@/domain/model'
import { rankVehicles } from '@/domain/race/ranking'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { raceCategory, sameCategory } from '@/application/race/raceRecords'
import type { ScoreEntry, ScoreStore } from '@/application/ports/storage'
import { isRaceTestDrive, type RaceResult, type RaceSetup, type RaceSplit, type RaceStanding } from '@/application/race/raceSessionTypes'

export interface RaceResultInput {
  readonly state: RaceState
  readonly track: Track | null
  readonly setup: RaceSetup | null
  readonly terminalReason: RaceResult['outcome'] | undefined
  readonly scoreStore: ScoreStore
  readonly recordScores?: boolean
  readonly now: () => number
  readonly splits: readonly RaceSplit[]
  readonly bestGhostTime: number | undefined
  readonly ghostPlayerTuning?: PlayerTuning
}

function ghostComparison(
  mode: RaceSetup['mode'],
  bestGhostTime: number | undefined,
  ghostPlayerTuning: PlayerTuning | undefined,
): Pick<RaceResult, 'ghostTime' | 'ghostPlayerTuning'> {
  if (mode !== 'ghost' || bestGhostTime === undefined) return {}
  return {
    ghostTime: bestGhostTime,
    ...(ghostPlayerTuning ? { ghostPlayerTuning } : {}),
  }
}

function bestComparableTime(scores: readonly ScoreEntry[], comparable: (score: ScoreEntry) => boolean): number | undefined {
  // Local/legacy stores can contain long histories. Never spread all
  // recorded times into one Math.min call (V8 has an argument limit).
  let previousBestTime: number | undefined
  for (const score of scores) {
    if (!comparable(score)) continue
    previousBestTime = previousBestTime === undefined
      ? score.time
      : Math.min(previousBestTime, score.time)
  }
  return previousBestTime
}

function recordPlayerTime(
  scoreStore: ScoreStore,
  track: Track,
  setup: RaceSetup,
  result: { category: ReturnType<typeof raceCategory>; playerTime: number | null },
  now: () => number,
): boolean {
  const { category, playerTime } = result
  if (playerTime === null) return true
  return scoreStore.record(track.id, {
    time: playerTime,
    category,
    ...(setup.playerTuning ? { playerTuning: setup.playerTuning } : {}),
    car: setup.car,
    difficulty: setup.difficulty,
    recordedAt: now(),
  })
}

function isNewRecord(time: number | null, previous: number | undefined): boolean {
  return time !== null && (previous === undefined || time < previous)
}

function raceResultTiming(track: Track, state: RaceState, splits: readonly RaceSplit[]) {
  return { routeKind: normalizeRouteKind(track.routeKind), splits: [...splits], finishGate: (state.timingGates?.length ?? 0) + 1 }
}

export function countsDrivingTime(setup: RaceSetup): boolean {
  return !setup.party && !isRaceTestDrive(setup) && setup.mode !== 'boost-practice'
}

function trainingGhost(setup: RaceSetup) {
  return setup.cupTraining && setup.weeklyGhost ? { ghostTime: setup.weeklyGhost.time } : {}
}

function isPracticeOnlySetup(setup: RaceSetup): boolean {
  return Boolean(setup.cupTraining || setup.cupPractice || isRaceTestDrive(setup))
}

export function withoutPlayerFinish(state: RaceState): RaceState {
  const player = state.vehicles.find((vehicle) => vehicle.player)
  if (!player || player.finishedAt === null) return state
  return { ...state, vehicles: state.vehicles.map((vehicle) =>
    vehicle.player ? { ...vehicle, finishedAt: null } : vehicle) }
}

function raceOutcome(setup: RaceSetup, terminalReason: RaceResult['outcome'] | undefined, player: RaceVehicle) {
  if (terminalReason) return terminalReason
  if ((setup.mode === 'nearby' || setup.mixedCup) && setup.driftTrial?.read().status === 'dnf') return 'timeout'
  return player.finishedAt !== null ? 'finished' : null
}

/** Record a completed race once, preserving category matching and write failures. */
export function createRaceResult(input: RaceResultInput): RaceResult | null {
    const { track, setup, state, terminalReason, splits } = input
    if (!track || !setup) return null
    const ranked = rankVehicles(state.vehicles, state.path.points.length, state.startPathIndex, state.reversed, normalizeRouteKind(track.routeKind))
    const player = ranked.find((vehicle) => vehicle.player)
    if (!player) return null
    const outcome = raceOutcome(setup, terminalReason, player)
    if (!outcome) return null
    const playerTime = outcome === 'finished' ? player.finishedAt : null
    const identity = { outcome, trackId: track.id, trackName: track.name, playerTime }
    const timing = raceResultTiming(track, state, splits)
    const unrecorded = { ...identity, newRecord: false, highScores: [] }
    if (setup.party) return {
      ...unrecorded, mode: 'nearby', playerTime: null, practiceOnly: true, playerPlace: setup.party.place, standings: [],
    }
    if (isPracticeOnlySetup(setup)) {
      return {
        ...unrecorded, ...timing, practiceOnly: true,
        ...trainingGhost(setup),
        mode: setup.mode ?? 'normal',
        playerPlace: ranked.indexOf(player) + 1, standings: ranked.map(toRaceStanding),
      }
    }
    if (setup.mode === 'nearby') {
      return {
        ...unrecorded, mode: 'nearby', playerPlace: 1, standings: [],
      }
    }
    if (setup.mode === 'boost-practice') {
      return { ...unrecorded, ...timing, mode: 'boost-practice', playerPlace: 1, standings: [toRaceStanding(player, 0)] }
    }
    return recordedRaceResult(input, { track, setup, ranked, player, identity, timing })
  }

interface RecordedRaceContext {
  readonly track: Track
  readonly setup: RaceSetup
  readonly ranked: ReturnType<typeof rankVehicles>
  readonly player: ReturnType<typeof rankVehicles>[number]
  readonly identity: Pick<RaceResult, 'outcome' | 'trackId' | 'trackName' | 'playerTime'>
  readonly timing: ReturnType<typeof raceResultTiming>
}

function recordedRaceResult(input: RaceResultInput, context: RecordedRaceContext): RaceResult {
    const { scoreStore, recordScores = true, now, bestGhostTime, ghostPlayerTuning } = input
    const { track, setup, ranked, player, identity, timing } = context
    const { playerTime } = identity
    const category = raceCategory(track, setup)
    const comparable = (score: ScoreEntry) => sameCategory(score, category, setup)
    const previousBestTime = bestComparableTime(scoreStore.forTrack(track.id), comparable)
    const recordCandidate = isNewRecord(playerTime, previousBestTime)
    const scoreSaved = recordScores && recordPlayerTime(scoreStore, track, setup, { category, playerTime }, now)
    return {
      ...identity, ...timing,
      mode: setup.mode ?? 'normal',
      ...(setup.playerTuning ? { playerTuning: setup.playerTuning } : {}),
      playerPlace: ranked.indexOf(player) + 1,
      newRecord: recordCandidate && scoreSaved,
      ...(previousBestTime !== undefined ? { previousBestTime } : {}),
      ...(recordScores && playerTime !== null && !scoreSaved ? { scoreSaveFailed: true } : {}),
      standings: ranked.map((vehicle, index) =>
        toRaceStanding(vehicle, index),
      ),
      highScores: scoreStore.forTrack(track.id).filter(comparable),
      ...ghostComparison(setup.mode, bestGhostTime, ghostPlayerTuning),
    }
  }

export function toRaceStanding(vehicle: RaceVehicle, index: number): RaceStanding {
    return {
      id: vehicle.id,
      car: vehicle.car,
      player: vehicle.player,
      place: index + 1,
      finishTime: vehicle.finishedAt,
      lap: vehicle.lap,
    }
  }
