import type { PlaygroundRun } from '@/domain/playground/model'
import type { Vector2 } from '@/domain/model'
import type { RaceSessionSnapshot } from '@/application/race/raceSession'

type Blast = (position: Vector2, done: () => void) => void
const effects = new WeakMap<PlaygroundRun, Blast>()

/** Only a mounted Time Bomb scene can defer returning to the menu. */
export function bindDetonation(game: PlaygroundRun, play: Blast): () => void {
  effects.set(game, play)
  return () => {
    if (effects.get(game) === play) effects.delete(game)
  }
}

export function showDetonation(snapshot: RaceSessionSnapshot, done: () => void): boolean {
  const game = snapshot.setup?.playground
  if (game?.rules.kind !== 'time-bomb' || game.read().outcome !== 'timeout') return false
  const effect = effects.get(game)
  const player = snapshot.state?.vehicles.find(car => car.player)
  if (!effect || !player) return false
  effect(player, done)
  return true
}
