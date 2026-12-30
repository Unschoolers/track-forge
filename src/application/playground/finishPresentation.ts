import type { PlaygroundRun } from '@/domain/playground/model'
import type { Vector2 } from '@/domain/model'
import type { RaceSessionSnapshot } from '@/application/race/raceSession'

type FinishEffect = (position: Vector2, done: () => void) => void
const effects = new WeakMap<PlaygroundRun, FinishEffect>()

/** Only a mounted mini-game scene can defer returning to the menu. */
export function bindPlaygroundFinish(game: PlaygroundRun, play: FinishEffect): () => void {
  effects.set(game, play)
  return () => {
    if (effects.get(game) === play) effects.delete(game)
  }
}

export function showPlaygroundFinish(snapshot: RaceSessionSnapshot, done: () => void): boolean {
  const game = snapshot.setup?.playground
  if (!game || !hasFinishEffect(game)) return false
  const effect = effects.get(game)
  const player = snapshot.state?.vehicles.find(car => car.player)
  if (!effect || !player) return false
  effect({ x: player.x, y: player.y }, done)
  return true
}

function hasFinishEffect(game: PlaygroundRun): boolean {
  const result = game.read()
  if (game.rules.kind === 'time-bomb') return result.outcome === 'timeout'
  return game.rules.kind === 'precision-jump' && result.distance !== undefined &&
    (result.outcome === 'complete' || result.outcome === 'miss')
}
