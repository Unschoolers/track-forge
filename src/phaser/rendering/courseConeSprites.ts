import Phaser from 'phaser'
import type { Track, Vector2 } from '@/domain/model'
import type { RoadRibbonSample, TrackGeometry } from '@/domain/track/trackGeometry'
import { CONE_SETTLE_SECONDS, CourseCones, type ConeImpact, type ConePainter } from '@/presentation/courseCones'
import { CONE, coneSprite } from '@/presentation/driftLot'
import { WORLD_RENDER_DEPTH } from './renderLayers'

const KEY = 'course-cones'
const FRAME = CONE.size * CONE.density
const SCALE = 1 / CONE.density
const LAYER_OFFSET = { cone: 0.1, shadow: 0.09 }
const DEPTH = WORLD_RENDER_DEPTH.scenery + LAYER_OFFSET.cone
const FRAMES = ['standing', 'fallen', 'shadow'] as const
const BATCH_SIZE = 256
const SHADOW = { width: 6, height: 4, offset: 2, opacity: 0.46, fade: 0.014 }
const HOP = { duration: 0.18, range: 0.24, rebound: 0.4, acceleration: 380, magnification: 0.012 }
const TUMBLE = { dragPower: 3, wobble: 0.34, wobbleTurns: 3, rolls: 2, foreshortening: 0.48 }
const FULL_TURN = Math.PI + Math.PI
const TIP_THRESHOLD = 0.3

/** Side view, with the same rubber base, reflective band and hollow nose as the upright stamp. */
function fallenCone(ctx: CanvasRenderingContext2D): void {
  const halfWidth = 5
  const highlights = { lit: 0.32, mid: 0.62 }
  const shell = ctx.createLinearGradient(-halfWidth, 0, halfWidth, 0)
  shell.addColorStop(0, '#b63810')
  shell.addColorStop(highlights.lit, '#ff9e3d')
  shell.addColorStop(highlights.mid, '#ff6819')
  shell.addColorStop(1, '#a2280c')
  ctx.fillStyle = '#131921'
  ctx.fill(new Path2D('M-6 4H6V7H-6Z'))
  ctx.fillStyle = '#b53210'
  ctx.fill(new Path2D('M-5.5 4H5.5V5.5H-5.5Z'))
  ctx.fillStyle = shell
  ctx.fill(new Path2D('M-5 4L-1.5 -8H1.5L5 4Z'))
  ctx.fillStyle = '#fff4db'
  ctx.fill(new Path2D('M-3.5 -1L-2.6 -4H2.6L3.5 -1Z'))
  ctx.fillStyle = '#63220f'
  ctx.fill(new Path2D('M-1.5 -8H1.5V-7H-1.5Z'))
}

function registerAtlas(scene: Phaser.Scene, sample: RoadRibbonSample): void {
  const texture = scene.textures.createCanvas(KEY, FRAME * FRAMES.length, FRAME)
  if (!texture) throw new Error('Unable to allocate cone atlas')
  const ctx = texture.getContext()
  ctx.drawImage(coneSprite(sample), 0, 0)
  ctx.save()
  ctx.scale(CONE.density, CONE.density)
  ctx.translate(CONE.size + CONE.radius, CONE.radius)
  fallenCone(ctx)
  ctx.translate(CONE.size, 0)
  ctx.fillStyle = '#121017'
  ctx.beginPath()
  ctx.ellipse(0, 0, SHADOW.width, SHADOW.height, 0, 0, FULL_TURN)
  ctx.fill()
  ctx.restore()
  for (const [index, name] of FRAMES.entries()) {
    texture.add(name, 0, index * FRAME, 0, FRAME, FRAME)
  }
  texture.refresh()
}

function bounce(age: number, strength: number): number {
  const duration = HOP.duration + strength * HOP.range
  const phase = age < duration ? age : age - duration
  const period = age < duration ? duration : duration * HOP.rebound
  return Math.max(0, HOP.acceleration * phase * (period - phase))
}

type Sprite = Phaser.GameObjects.Image

interface ConePose extends Vector2 {
  readonly frame: 'standing' | 'fallen'
  readonly rotation: number
  readonly scaleX: number
  readonly scaleY: number
}

class CourseConeSprites implements ConePainter {
  private readonly batches: Phaser.GameObjects.SpriteGPULayer[] = []
  private readonly useBatch: boolean
  private readonly cones: Sprite[] = []
  private readonly shadows: Sprite[] = []

  constructor(private readonly scene: Phaser.Scene, private readonly reducedMotion: boolean) {
    this.useBatch = scene.game.renderer.type === Phaser.WEBGL && typeof scene.add.spriteGPULayer === 'function'
  }

  private draw(slot: number, pose: ConePose): void {
    if (this.useBatch) {
      // Fixed buffers avoid reallocating a large sheet as the camera moves.
      const batch = Math.floor(slot / BATCH_SIZE)
      const index = slot % BATCH_SIZE
      this.batches[batch] ??= this.scene.add.spriteGPULayer(KEY, BATCH_SIZE).setDepth(DEPTH)
      const layer = this.batches[batch]
      if (index < layer.memberCount) layer.editMember(index, pose)
      else layer.addMember(pose)
      return
    }
    this.acquire(this.cones, slot, pose.frame, DEPTH)
      .setPosition(pose.x, pose.y).setRotation(pose.rotation).setScale(pose.scaleX, pose.scaleY)
  }

  private acquire(pool: Sprite[], slot: number, frame: string, depth: number): Sprite {
    let sprite = pool[slot]
    if (!sprite) {
      sprite = this.scene.add.image(0, 0, KEY, frame).setDepth(depth).setScale(SCALE)
      pool[slot] = sprite
    }
    if (sprite.frame.name !== frame) sprite.setFrame(frame)
    return sprite.setVisible(true)
  }

  stand(slot: number, position: Vector2, rotation: number): void {
    this.shadows[slot]?.setVisible(false)
    this.draw(slot, { x: position.x, y: position.y, frame: 'standing', rotation, scaleX: SCALE, scaleY: SCALE })
  }

  move(slot: number, hit: ConeImpact, age: number): void {
    const { origin, vx, vy, strength, rotation, spin } = hit
    const t = Math.min(1, age / CONE_SETTLE_SECONDS)
    const travel = (1 - (1 - t) ** TUMBLE.dragPower) * CONE_SETTLE_SECONDS / TUMBLE.dragPower
    const x = origin.x + vx * travel, y = origin.y + vy * travel
    const knockedOver = strength >= TIP_THRESHOLD
    const lift = knockedOver && !this.reducedMotion ? bounce(age, strength) : 0
    const angle = this.reducedMotion ? rotation : rotation + spin * travel * TUMBLE.dragPower +
      Math.sin(t * FULL_TURN * TUMBLE.wobbleTurns) * (1 - t) * TUMBLE.wobble
    if (!knockedOver) {
      this.stand(slot, { x, y }, angle)
      return
    }
    this.acquire(this.shadows, slot, 'shadow', WORLD_RENDER_DEPTH.scenery + LAYER_OFFSET.shadow)
      .setPosition(x + SHADOW.offset, y + SHADOW.offset).setRotation(angle).setAlpha(SHADOW.opacity - lift * SHADOW.fade)
    const size = SCALE * (1 + lift * HOP.magnification)
    const roll = this.reducedMotion ? 1 : 1 - Math.abs(Math.sin(t * FULL_TURN * TUMBLE.rolls)) * (1 - t) * TUMBLE.foreshortening
    this.draw(slot, { x, y: y - lift, frame: 'fallen', rotation: angle, scaleX: size, scaleY: size * roll })
  }

  trim(count: number): void {
    for (const [index, batch] of this.batches.entries()) {
      const keep = Math.max(0, count - index * BATCH_SIZE)
      if (keep < batch.memberCount) batch.removeMembers(keep, batch.memberCount - keep)
    }
    const end = Math.max(this.cones.length, this.shadows.length)
    for (let i = count; i < end; i++) {
      this.cones[i]?.setVisible(false)
      this.shadows[i]?.setVisible(false)
    }
  }

  destroy(): void {
    for (const layer of this.batches) layer.destroy()
    for (const cone of this.cones) cone.destroy()
    for (const shadow of this.shadows) shadow?.destroy()
    this.scene.textures.remove(KEY)
  }
}

export function createCourseCones(
  scene: Phaser.Scene, track: Pick<Track, 'points'>, geometry: TrackGeometry,
  options: { drift: boolean; reducedMotion: boolean; onHit: ((strength: number) => void) | undefined },
): CourseCones | undefined {
  const first = geometry.ribbon[0]
  if (!first || (!options.drift && !track.points.some(p => p.decoration?.startsWith('cones')))) return undefined
  registerAtlas(scene, first)
  return new CourseCones(new CourseConeSprites(scene, options.reducedMotion), options.onHit)
}
