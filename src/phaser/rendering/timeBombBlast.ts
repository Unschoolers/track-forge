import Phaser from 'phaser'
import { bindPlaygroundFinish } from '@/application/playground/finishPresentation'
import type { Vector2 } from '@/domain/model'
import type { PlaygroundRun } from '@/domain/playground/model'
import { particleTexture } from './nativeRaceParticles'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import { timeBombFragment } from './timeBombShader'

const BLAST = { duration: 1450, reduced: 550, size: 256, shake: 145, intensity: .006, sparks: 54, fragments: 17, clouds: 18, wisps: 12 }
const HEAT = {
  copper: 0x6e3824, cinder: 0x443730, soot: 0x383637, char: 0x302725, steel: 0x111417, rust: 0x72462d,
  whiteHot: 0xfff8cc, gold: 0xffb52f, ember: 0xfc4212, light: 0xfff093, flame: 0xff7c1e, coal: 0x5e3827, ash: 0x272327,
}
const MS = 1000
const DEPTH = WORLD_RENDER_DEPTH.nightLight + 1

function ignite(scene: Phaser.Scene, { x, y }: Vector2) {
  const start = scene.time.now
  scene.add.particles(x, y, particleTexture(scene, 'puff'), {
    emitting: false, speed: { min: 25, max: 78 }, lifespan: BLAST.duration,
    delay: { min: 120, max: 260 }, scale: { start: .28, end: 1.65, ease: 'Quad.easeOut' },
    color: [HEAT.copper, HEAT.cinder, HEAT.soot], alpha: { start: .56, end: 0, ease: 'Quad.easeIn' },
    rotate: { min: 0, max: 360 },
  }).setDepth(DEPTH).explode(BLAST.wisps)
  scene.add.shader({
    name: 'wheel-time-bomb', fragmentSource: timeBombFragment,
    setupUniforms: (set: (name: string, value: number) => void) => set('age', (scene.time.now - start) / MS),
  }, x, y, BLAST.size, BLAST.size).setDepth(DEPTH)
}

function fragments(scene: Phaser.Scene, { x, y }: Vector2) {
  scene.add.particles(x, y, particleTexture(scene, 'debris'), {
    emitting: false, speed: { min: 118, max: 355 }, lifespan: { min: 460, max: 1150 },
    rotate: { start: 0, end: 630 }, scale: { start: .63, end: .12 },
    tint: [HEAT.char, HEAT.steel, HEAT.rust], alpha: { start: 1, end: 0, ease: 'Cubic.easeIn' },
  }).setDepth(DEPTH).explode(BLAST.fragments)
  scene.add.particles(x, y, particleTexture(scene, 'spark'), {
    emitting: false, speed: { min: 106, max: 486 }, lifespan: { min: 280, max: 1090 },
    scaleX: { start: 1.75, end: .1, ease: 'Quad.easeOut' }, scaleY: { start: .34, end: .05 },
    alpha: { start: 1, end: 0, ease: 'Cubic.easeIn' },
    color: [HEAT.whiteHot, HEAT.gold, HEAT.ember], blendMode: Phaser.BlendModes.ADD,
    emitCallback: (particle: Phaser.GameObjects.Particles.Particle) => { particle.angle = Phaser.Math.RadToDeg(Math.atan2(particle.velocityY, particle.velocityX)) },
  }).setDepth(DEPTH + 1).explode(BLAST.sparks)
}

function smoke(scene: Phaser.Scene, { x, y }: Vector2, reduced: boolean) {
  scene.add.particles(x, y, particleTexture(scene, 'puff'), {
    emitting: false, speed: reduced ? 0 : { min: 10, max: 62 }, lifespan: BLAST.duration,
    scale: { start: .53, end: 2.35, ease: 'Quad.easeOut' },
    color: [HEAT.light, HEAT.flame, HEAT.coal, HEAT.ash], alpha: { start: .95, end: .66 },
    rotate: { min: 0, max: 360 },
  }).setDepth(DEPTH).explode(BLAST.clouds)
}

/** No gameplay clock, replay or regular-race render hooks. Scene shutdown
 * owns the emitters and clock, including when a player exits mid-blast. */
export function mountBlast(scene: Phaser.Scene, game: PlaygroundRun, removeVehicle: () => void) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  let active = false
  const unbind = bindPlaygroundFinish(game, (position, done) => {
    if (active) return
    active = true
    scene.time.delayedCall(reduced ? BLAST.reduced : BLAST.duration, done)
    removeVehicle()
    if (!reduced && scene.game.renderer.type === Phaser.WEBGL) ignite(scene, position)
    else smoke(scene, position, reduced)
    if (reduced) return
    scene.cameras.main.shake(BLAST.shake, BLAST.intensity)
    fragments(scene, position)
  })
  scene.events.once('shutdown', unbind)
}

/** Repeated non-eliminating bursts release their emitters before the next fuse. */
export function partyBlast(scene: Phaser.Scene, position: Vector2) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const start = scene.children.length
  smoke(scene, position, reduced)
  if (!reduced) fragments(scene, position)
  const burst = scene.children.list.slice(start)
  scene.time.delayedCall(BLAST.duration, () => {
    for (const item of burst) item.destroy()
  })
}
