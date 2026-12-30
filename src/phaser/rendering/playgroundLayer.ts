import { mountLanding, type ObjectivePresentation } from './landingReveal'
import type Phaser from 'phaser'
import type { PlaygroundRun } from '@/domain/playground/model'
import { drawCoin, drawTarget } from './arcadeObjects'
import type { RaceSessionPort } from '@/application/race/raceSession'
import { WORLD_RENDER_DEPTH } from './renderLayers'

/** One scene-owned batch. Rebuild only when a token disappears. */
export function mountObjectives(scene: Phaser.Scene, session: RaceSessionPort, run: PlaygroundRun, view: ObjectivePresentation) {
  const rules = run.rules
  if (rules.kind === 'time-bomb') return
  const graphics = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.vehicleShadow)
  if (rules.kind === 'precision-jump') {
    drawTarget(graphics, rules.target)
    mountLanding(scene, run, rules.target, view)
    return
  }
  let collected: ReadonlySet<number> | undefined
  const paint = () => {
    const current = run.read().collected
    if (collected === current) return
    collected = current
    graphics.clear()
    rules.coins.forEach((position, index) => {
      if (!current.has(index)) drawCoin(graphics, position)
    })
  }
  paint()
  scene.events.once('shutdown', session.subscribe(paint))
}
