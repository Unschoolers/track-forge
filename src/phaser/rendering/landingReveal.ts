import type Phaser from 'phaser'
import { bindPlaygroundFinish } from '@/application/playground/finishPresentation'
import { TAU } from '@/domain/config'
import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import { targetRadius, type ObjectivePoint, type PlaygroundRun } from '@/domain/playground/model'
import { IMPACT_MS, LANDING_MS, landingCamera, landingFocus } from '@/phaser/camera/landingCamera'
import { smoothstep } from '@/phaser/camera/raceCamera'
import { drawTarget } from './arcadeObjects'
import { WORLD_RENDER_DEPTH } from './renderLayers'

export interface ObjectivePresentation {
  removeVehicle(): void
  refreshGround(rotation: number): void
}

const DEPTH = WORLD_RENDER_DEPTH.nightLight + 1
const INK = { dark: 0x071928, cyan: 0x22f4ef, white: 0xf4ffff }
const DIAL = { ticks: 48, major: 4, inner: 1.05, long: 1.14, short: 1.09, stroke: .013, outline: .026, cross: .068 }
const PIN = { rim: 9, border: 7.5, fill: 5, unit: 365, pulse: 1_490, spread: 23, alpha: .82 }
const TRACE = { outline: 3.6, bright: 1.7, revealMs: 1_100 }
const HALF = .5
const SHADE = { opacity: .48, size: 2 }

function drawDial(scene: Phaser.Scene, target: ObjectivePoint) {
  const ring = scene.add.graphics().setDepth(DEPTH).setPosition(target.x, target.y)
  const radius = targetRadius(target)
  // Lift the actual target above scenery as the car clears, including at night.
  ring.fillStyle(INK.dark).fillCircle(0, 0, radius)
  drawTarget(ring, { ...target, x: 0, y: 0 })
  const cross = radius * DIAL.cross
  ring.lineStyle(radius * DIAL.stroke, INK.dark)
  ring.lineBetween(-cross, 0, cross, 0).lineBetween(0, -cross, 0, cross)
  for (let i = 0; i < DIAL.ticks; i++) {
    const angle = i * TAU / DIAL.ticks
    const x = Math.cos(angle) * radius
    const y = Math.sin(angle) * radius
    const end = i % DIAL.major === 0 ? DIAL.long : DIAL.short
    ring.lineStyle(radius * DIAL.outline, INK.dark, HALF).lineBetween(x * DIAL.inner, y * DIAL.inner, x * end, y * end)
    ring.lineStyle(radius * DIAL.stroke, INK.white).lineBetween(x * DIAL.inner, y * DIAL.inner, x * end, y * end)
  }
  return ring
}

function landingMarks(scene: Phaser.Scene, target: ObjectivePoint, point: Vector2, reduced: boolean) {
  const shade = scene.add.graphics().setDepth(DEPTH).fillStyle(INK.dark, SHADE.opacity).fillRect(-1, -1, SHADE.size, SHADE.size)
  const dial = drawDial(scene, target)
  const trace = scene.add.graphics().setDepth(DEPTH).setPosition(target.x, target.y)
  const dx = point.x - target.x
  const dy = point.y - target.y
  if (dx || dy) {
    const scale = target.scale ?? 1
    trace.lineStyle(TRACE.outline * scale, INK.dark).lineBetween(0, 0, dx, dy)
    trace.lineStyle(TRACE.bright * scale, INK.cyan).lineBetween(0, 0, dx, dy)
  }
  // Only the marker size is screen-relative. Its anchor stays at the exact touchdown.
  const mark = () => scene.add.graphics().setDepth(DEPTH).setPosition(point.x, point.y)
  const echo = mark().lineStyle(1, INK.cyan).strokeCircle(0, 0, PIN.rim)
  const dot = mark().fillStyle(INK.white).fillCircle(0, 0, PIN.rim)
  dot.fillStyle(INK.dark).fillCircle(0, 0, PIN.border)
  dot.fillStyle(INK.cyan).fillCircle(0, 0, PIN.fill)
  return (elapsed: number) => {
    const { width, height, zoom, scrollX, scrollY } = scene.cameras.main
    const size = Math.min(width, height) / PIN.unit / zoom
    const fraction = reduced ? 1 : smoothstep(clamp((elapsed - IMPACT_MS) / TRACE.revealMs, 0, 1))
    const pulse = reduced ? 1 : (elapsed % PIN.pulse) / PIN.pulse
    shade.setPosition(scrollX + width * HALF, scrollY + height * HALF).setScale(Math.max(width, height) / zoom).setAlpha(fraction)
    dial.setAlpha(fraction)
    trace.setAlpha(fraction).setScale(fraction)
    dot.setScale(size)
    echo.setScale(size * (1 + pulse * PIN.spread / PIN.rim)).setAlpha(PIN.alpha * (1 - pulse))
  }
}

function reveal(scene: Phaser.Scene, target: ObjectivePoint, point: Vector2, view: ObjectivePresentation, done: () => void) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const camera = scene.cameras.main
  const focus = landingFocus(target, point)
  const marks = landingMarks(scene, target, point, reduced)
  let start: ReturnType<typeof landingCamera> | undefined
  const clock = scene.time.delayedCall(LANDING_MS, () => {
    scene.events.off('postupdate', update)
    done()
  })
  function update() {
    const elapsed = clock.getElapsed()
    if (elapsed < IMPACT_MS && !reduced) return marks(elapsed)
    if (!start) {
      const { scrollX, scrollY, width, height, zoom, rotation } = camera.toJSON()
      start = { x: scrollX + width * HALF, y: scrollY + height * HALF, zoom, rotation }
      view.removeVehicle()
    }
    const frame = landingCamera(start, focus, camera, elapsed, reduced)
    camera.setZoom(frame.zoom).setRotation(frame.rotation).centerOn(frame.x, frame.y)
    view.refreshGround(frame.rotation)
    marks(elapsed)
  }
  scene.events.on('postupdate', update)
  scene.events.once('shutdown', () => scene.events.off('postupdate', update))
}

export function mountLanding(scene: Phaser.Scene, game: PlaygroundRun, target: ObjectivePoint, view: ObjectivePresentation) {
  let active = false
  const unbind = bindPlaygroundFinish(game, (point, done) => {
    if (active) return
    active = true
    reveal(scene, target, point, view, done)
  })
  scene.events.once('shutdown', unbind)
}
