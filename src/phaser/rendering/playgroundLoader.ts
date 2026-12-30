import type Phaser from 'phaser'
import type { RaceSessionPort } from '@/application/race/raceSession'
import type { SceneControllerPort } from '@/phaser/sceneControllerPort'
import type { ObjectivePresentation } from './landingReveal'

export function showPlaygroundObjectives(scene: Phaser.Scene, session: RaceSessionPort, controller: SceneControllerPort, view: ObjectivePresentation) {
  const { setup, runId } = session.snapshot()
  const game = setup?.playground
  if (!game) return false
  const active = () => session.snapshot().runId === runId && scene.sys.isActive()
  if (game.rules.kind === 'time-bomb') {
    void import('./timeBombBlast').then(({ mountBlast }) => {
      if (active()) mountBlast(scene, game, view.removeVehicle)
    }).catch(error => console.error('Could not load Time Bomb effect.', error))
    return false // Retain ordinary checkpoint markings.
  }
  void import('./playgroundLayer').then(({ mountObjectives }) => {
    if (active()) mountObjectives(scene, session, game, view)
  }).catch(error => {
    console.error('Could not draw Playground objectives.', error)
    if (active()) controller.dispatch({ type: setup?.arcade ? 'abandon-race' : 'exit-editor-test-drive' })
  })
  return true
}
