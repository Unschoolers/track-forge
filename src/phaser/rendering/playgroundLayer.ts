import type Phaser from 'phaser'
import type { PlaygroundRun } from '@/domain/playground/model'
import { TARGET_RADIUS } from '@/domain/playground/model'
import type { Vector2 } from '@/domain/model'
import type { RaceSessionPort } from '@/application/race/raceSession'
import { WORLD_RENDER_DEPTH } from './renderLayers'

const TOKEN = { shadow: 17, radius: 15, inset: 10, lift: 3, sparkle: 4, stroke: 2 }
const RINGS = { band: .68, bull: .28, spot: .12, edge: 4, hairline: 2 }
const OPACITY = { shadow: .44, target: .72, band: .92 }
const INK = { black: 0x161a22, shadow: 0x73390f, orange: 0xff8d18, gold: 0xffcc37, ivory: 0xfff8d6, red: 0xf24628 }

function coin(graphics: Phaser.GameObjects.Graphics, { x, y }: Vector2) {
  graphics.fillStyle(INK.black, OPACITY.shadow).fillCircle(x, y + TOKEN.lift, TOKEN.shadow)
  graphics.fillStyle(INK.shadow).fillCircle(x, y + TOKEN.lift, TOKEN.radius)
  graphics.fillStyle(INK.gold).fillCircle(x, y, TOKEN.radius)
  graphics.lineStyle(TOKEN.stroke, INK.ivory).strokeCircle(x, y, TOKEN.radius)
  graphics.lineStyle(TOKEN.stroke, INK.orange).strokeCircle(x, y, TOKEN.inset)
  graphics.fillStyle(INK.ivory).fillTriangle(x, y - TOKEN.inset, x - TOKEN.sparkle, y, x + TOKEN.sparkle, y)
  graphics.fillStyle(INK.orange).fillTriangle(x, y + TOKEN.inset, x - TOKEN.sparkle, y, x + TOKEN.sparkle, y)
}

function bullseye(graphics: Phaser.GameObjects.Graphics, { x, y }: Vector2) {
  graphics.fillStyle(INK.red, OPACITY.target).fillCircle(x, y, TARGET_RADIUS)
  graphics.lineStyle(RINGS.edge, INK.ivory).strokeCircle(x, y, TARGET_RADIUS)
  graphics.lineStyle(RINGS.hairline, INK.black).strokeCircle(x, y, TARGET_RADIUS + RINGS.hairline)
  graphics.fillStyle(INK.ivory, OPACITY.band).fillCircle(x, y, TARGET_RADIUS * RINGS.band)
  graphics.fillStyle(INK.red).fillCircle(x, y, TARGET_RADIUS * RINGS.bull)
  graphics.fillStyle(INK.ivory).fillCircle(x, y, TARGET_RADIUS * RINGS.spot)
}

/** One scene-owned batch. Rebuild only when a token disappears. */
export function mountObjectives(scene: Phaser.Scene, session: RaceSessionPort, run: PlaygroundRun) {
  const rules = run.rules
  if (rules.kind === 'time-bomb') return
  const graphics = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.vehicleShadow)
  if (rules.kind === 'precision-jump') {
    bullseye(graphics, rules.target)
    return
  }
  let collected: ReadonlySet<number> | undefined
  const paint = () => {
    const current = run.read().collected
    if (collected === current) return
    collected = current
    graphics.clear()
    rules.coins.forEach((position, index) => {
      if (!current.has(index)) coin(graphics, position)
    })
  }
  paint()
  scene.events.once('shutdown', session.subscribe(paint))
}
