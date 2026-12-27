import type Phaser from 'phaser'
import type { AppSnapshot } from '@/application/appState'
import type { RaceSessionSnapshot } from '@/application/race/raceSession'

/** Results artwork is opaque. Suspend drawing, not the finishing-rival simulation.
 * Phaser creates a new visible main camera whenever the race scene restarts. */
export function hideCoveredRacePresentation(camera: Phaser.Cameras.Scene2D.Camera | undefined,
  app: AppSnapshot | undefined, session: RaceSessionSnapshot): boolean {
  const covered = app?.overlay?.type === 'results' && session.state?.phase === 'finished'
  if (camera && camera.visible === covered) camera.setVisible(!covered)
  return covered
}
