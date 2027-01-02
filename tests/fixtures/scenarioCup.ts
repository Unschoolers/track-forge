import { advanceCup, type CircuitCup, recordCupResult } from '@/application/race/circuitCup'
import type { RaceStanding } from '@/application/race/raceSessionTypes'
import type { CarId } from '@/domain/model'

export function cupWinningStandings(car: CarId = 'blue', finishTime = 10): RaceStanding[] {
  return [{ id: 'player', car, player: true, place: 1, finishTime, lap: 1 }]
}

export function finishCupRounds(
  cup: CircuitCup, rounds: number, standings = cupWinningStandings(), now?: () => number,
): CircuitCup {
  let result = cup
  for (let round = 0; round < rounds; round++) {
    result = recordCupResult(round ? advanceCup(result) : result, standings, now?.())
  }
  return result
}
