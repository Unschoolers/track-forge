import type { PlayerTuning } from '@/domain/race/playerTuning'
import { normalizeRouteKind, type Track } from '@/domain/model'
import { rankVehicles } from '@/domain/race/ranking'
import type { RaceOutcome, RaceState, RaceVehicle } from '@/domain/race/raceState'
import { raceCategory, sameCategory } from '@/application/race/raceRecords'
import type { ScoreEntry, ScoreStore } from '@/application/ports/storage'
import type { RaceResult, RaceSetup, RaceSplit, RaceStanding } from '@/application/race/raceSessionTypes'

export interface RaceResultInput {
  readonly state: RaceState
  readonly track: Track | null
  readonly setup: RaceSetup | null
  readonly terminalReason: RaceOutcome | undefined
  readonly scoreStore: ScoreStore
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
  category: ReturnType<typeof raceCategory>,
  playerTime: number | null,
  now: () => number,
): boolean {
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

/** Record a completed race once, preserving category matching and write failures. */
export function createRaceResult({ track, setup, state, terminalReason, scoreStore, now, splits, bestGhostTime, ghostPlayerTuning }: RaceResultInput): RaceResult | null {
    if (!track || !setup) return null
    const ranked = rankVehicles(state.vehicles, state.path.points.length, state.startPathIndex, state.reversed, normalizeRouteKind(track?.routeKind))
    const player = ranked.find((vehicle) => vehicle.player)
    if (!player) return null
    const outcome =
      terminalReason ??
      (player.finishedAt !== null ? 'finished' : null)
    if (!outcome) return null
    if (setup.previewSkin) {
      return {
        featureLab: true, mode: setup.mode ?? 'normal', outcome, routeKind: normalizeRouteKind(track.routeKind),
        trackId: track.id, trackName: track.name, playerPlace: ranked.indexOf(player) + 1,
        playerTime: outcome === 'finished' ? player.finishedAt : null, newRecord: false,
        splits: [...splits], finishGate: (state.timingGates?.length ?? 0) + 1,
        standings: ranked.map(toRaceStanding), highScores: [],
      }
    }
    if (setup.mode === 'nearby') {
      return {
        mode: 'nearby', outcome, trackId: track.id, trackName: track.name,
        playerPlace: 1, playerTime: outcome === 'finished' ? player.finishedAt : null,
        newRecord: false, standings: [], highScores: [],
      }
    }
    if (setup.mode === 'boost-practice') {
      const playerTime = outcome === 'finished' ? player.finishedAt : null
      return {
        mode: 'boost-practice', outcome, routeKind: normalizeRouteKind(track.routeKind),
        splits: [...splits], finishGate: (state.timingGates?.length ?? 0) + 1,
        trackId: track.id, trackName: track.name, playerPlace: 1, playerTime,
        newRecord: false,
        standings: [toRaceStanding(player, 0)],
        highScores: [],
      }
    }
    const category = raceCategory(track, setup)
    const comparable = (score: ScoreEntry) => sameCategory(score, category, setup)
    const previousBestTime = bestComparableTime(scoreStore.forTrack(track.id), comparable)
    const playerTime =
      outcome === 'finished' ? player.finishedAt : null
    const recordCandidate =
      playerTime !== null &&
      (previousBestTime === undefined || playerTime < previousBestTime)
    const scoreSaved = recordPlayerTime(scoreStore, track, setup, category, playerTime, now)
    return {
      outcome,
      mode: setup.mode ?? 'normal',
      ...(setup.playerTuning ? { playerTuning: setup.playerTuning } : {}),
      routeKind: normalizeRouteKind(track.routeKind),
      splits: [...splits],
      finishGate: (state.timingGates?.length ?? 0) + 1,
      trackId: track.id,
      trackName: track.name,
      playerPlace: ranked.indexOf(player) + 1,
      playerTime,
      newRecord: recordCandidate && scoreSaved,
      ...(previousBestTime !== undefined ? { previousBestTime } : {}),
      ...(playerTime !== null && !scoreSaved ? { scoreSaveFailed: true } : {}),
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
