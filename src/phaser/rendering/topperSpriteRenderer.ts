import type Phaser from 'phaser'
import { TOPPER_COLORS, type PlayerIdentity } from '@/application/multiplayer/playerIdentity'
import type { Vector2 } from '@/domain/model'
import { ANTENNA, TOPPER_ATLAS_CELL_SIZE, TOPPER_ATLAS_URL, topperAtlasFrame } from '@/presentation/topperAtlas'

import { AntennaSpring } from './antennaSpring'

type TrafficPose = Vector2 & { readonly z?: number; readonly finishedAt?: number | null }
type TopperPose = TrafficPose & { readonly angle: number; readonly yawRate?: number }
const SAME_LEVEL = 8
const ROOF_RADIUS = 23
const OPEN_RADIUS = 39
const FOLDED_SIZE = .78
const ANTENNA_STYLE = { edge: 0x101821, edgeWidth: 2, silver: 0xd5dfeb, width: .8, foot: 1.8, fallbackRadius: .38 }
const HERMITE = { quadratic: 3, cubic: -2 }
const TEXTURE_KEY = 'trackforge-topper-atlas'
/** Load once through Phaser's shared texture manager. */
export function preloadTopperAtlas(scene: Phaser.Scene): void {
  if (!scene.textures.exists(TEXTURE_KEY)) {
    scene.load.spritesheet(TEXTURE_KEY, TOPPER_ATLAS_URL, {
      frameWidth: TOPPER_ATLAS_CELL_SIZE,
      frameHeight: TOPPER_ATLAS_CELL_SIZE,
    })
  }
}

/** Scene-owned, pooled emblems. Rotation follows the camera's screen axes. */
export class TopperSpriteRenderer {
  private readonly sprites: Phaser.GameObjects.Image[] = []
  private used = 0
  private readonly traffic: TrafficPose[] = []

  private readonly springs = new WeakMap<PlayerIdentity, AntennaSpring>()
  private seconds = 0

  constructor(private readonly scene: Phaser.Scene, private readonly reducedMotion = false) {}

  beginFrame(seconds = 0, cars?: readonly TrafficPose[], nearby?: readonly { readonly pose: TrafficPose }[]): void {
    this.traffic.length = 0
    if (cars) for (const car of cars) {
      if (car.finishedAt === null || car.finishedAt === undefined) this.traffic.push(car)
    }
    if (nearby) for (const { pose } of nearby) this.traffic.push(pose)
    this.seconds = seconds
    this.used = 0
  }

  /** Foreshorten toward the roof when a rival would appear to own the
   * ornament. Smooth falloff keeps the mast continuous through a pass. */
  private extension(owner: TrafficPose, x: number, y: number, scale: number): number {
    const range = OPEN_RADIUS * scale
    let nearest = range * range
    for (const car of this.traffic) {
      if (car === owner || Math.abs((car.z ?? 0) - (owner.z ?? 0)) >= SAME_LEVEL) continue
      const dx = car.x - x, dy = car.y - y
      nearest = Math.min(nearest, dx * dx + dy * dy)
    }
    if (nearest >= range * range) return 1
    const distance = Math.sqrt(nearest) / scale
    const t = Math.max(0, (distance - ROOF_RADIUS) / (OPEN_RADIUS - ROOF_RADIUS))
    return t * t * (HERMITE.quadratic + HERMITE.cubic * t)
  }

  private springFor(identity: PlayerIdentity): AntennaSpring {
    let spring = this.springs.get(identity)
    if (!spring) {
      spring = new AntennaSpring()
      this.springs.set(identity, spring)
    }
    return spring
  }

  draw(graphics: Phaser.GameObjects.Graphics, pose: TopperPose, scale: Vector2,
    cameraRotation: number, identity: PlayerIdentity): void {
    const sin = Math.sin(pose.angle)
    const cos = Math.cos(pose.angle)
    const x = pose.x + ANTENNA.mountX * scale.x * cos
    const y = pose.y + ANTENNA.mountX * scale.x * sin
    const baseX = x - ANTENNA.mountY * scale.y * sin
    const baseY = y + ANTENNA.mountY * scale.y * cos
    const lean = this.reducedMotion ? 0 : this.springFor(identity).step(pose.angle, this.seconds, pose.yawRate)
    const length = (ANTENNA.mountY - ANTENNA.tipY) * scale.y
    const dx = length * Math.sin(pose.angle + lean)
    const dy = -length * Math.cos(pose.angle + lean)
    const extension = this.extension(pose, baseX + dx, baseY + dy, scale.y)
    const cx = baseX + dx * extension
    const cy = baseY + dy * extension
    const size = ANTENNA.size * scale.y * (FOLDED_SIZE + (1 - FOLDED_SIZE) * extension)
    if (extension > 0) {
      graphics.lineStyle(ANTENNA_STYLE.edgeWidth * scale.y, ANTENNA_STYLE.edge, 1)
      graphics.lineBetween(baseX, baseY, cx, cy)
      graphics.lineStyle(ANTENNA_STYLE.width * scale.y, ANTENNA_STYLE.silver, 1)
      graphics.lineBetween(baseX, baseY, cx, cy)
    }
    graphics.fillStyle(ANTENNA_STYLE.edge, 1)
    graphics.fillCircle(baseX, baseY, ANTENNA_STYLE.foot * scale.y)

    if (!this.scene.textures.exists(TEXTURE_KEY)) {
      graphics.fillStyle(TOPPER_COLORS[identity.color], 1)
      graphics.fillCircle(cx, cy, size * ANTENNA_STYLE.fallbackRadius)
      return
    }

    const frame = topperAtlasFrame(identity)
    let sprite = this.sprites[this.used]
    if (!sprite) {
      sprite = this.scene.add.image(cx, cy, TEXTURE_KEY, frame)
      this.sprites.push(sprite)
    }
    this.used++
    if (Number(sprite.frame.name) !== frame) sprite.setFrame(frame)
    if (sprite.depth !== graphics.depth + 0.1) sprite.setDepth(graphics.depth + 0.1)
    sprite.setPosition(cx, cy).setRotation(lean - cameraRotation).setDisplaySize(size, size).setVisible(true)
  }

  endFrame(): void {
    for (let index = this.used; index < this.sprites.length; index++) this.sprites[index]?.setVisible(false)
  }

  destroy(): void {
    for (const sprite of this.sprites) sprite.destroy()
    this.sprites.length = 0
    this.traffic.length = 0
    this.used = 0
  }
}
