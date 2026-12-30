import type Phaser from 'phaser'
import type { RaceSessionPort } from '@/application/race/raceSession'
import type { SceneControllerPort } from '@/phaser/sceneControllerPort'

export function showPlaygroundObjectives(scene: Phaser.Scene, session: RaceSessionPort, controller: SceneControllerPort) {
  const { setup, runId } = session.snapshot()
  const game = setup?.playground
  if (!game || game.rules.kind === 'time-bomb') return false
  const active = () => session.snapshot().runId === runId && scene.sys.isActive()
  void import('./playgroundLayer').then(({ mountObjectives }) => {
    if (active()) mountObjectives(scene, session, game)
  }).catch(error => {
    console.error('Could not draw Playground objectives.', error)
    if (active()) controller.dispatch({ type: setup?.arcade ? 'abandon-race' : 'exit-editor-test-drive' })
  })
  return true
}
