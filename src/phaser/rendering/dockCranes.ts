import { BOOM_CENTER, CRANE_PARTS, craneAtlas, type CranePart } from '@/presentation/environments/craneArt'
import { CranePose, YARD } from '@/presentation/environments/craneMotion'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import { BOOM } from '@/presentation/environments/harborCrane'
import type { ZoneItem } from '@/presentation/environments/zoneItem'
import { zoneStampBounds } from '@/presentation/environments/zoneViewBounds'
import { projectSunShadow } from './lighting'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import type { ZoneScene, ZoneSprite } from './zoneRenderTypes'

const HALF = .5
const CRANE_DEPTH_OFFSET = .375
const BASE_DEPTH = WORLD_RENDER_DEPTH.tallScenery + CRANE_DEPTH_OFFSET
const PARALLAX = .035
const SHADOW = { gap: 1.6, lift: 7, moon: .62 }
const SUN = projectSunShadow({ x: 0, y: 0 }, 1)

function register(scene: ZoneScene, key: string, night: boolean): void {
  const texture = scene.textures.create(key, craneAtlas(night))
  if (!texture) throw new Error('Could not register crane atlas')
  for (const [part, { x, y, w, h }] of Object.entries(CRANE_PARTS)) {
    if (!texture.add(part, 0, x, y, w, h)) {
      scene.textures.remove(key)
      throw new Error(`Missing dock crane frame ${part}`)
    }
  }
}

class DockCrane {
  private readonly pose = new CranePose()
  private readonly parts: ZoneSprite[] = []
  private readonly shadow: ZoneSprite
  private readonly cargo: ZoneSprite
  private readonly cables: ZoneSprite
  private readonly spreader: ZoneSprite
  private readonly beam: ZoneSprite
  private readonly trolley: ZoneSprite
  private readonly boom: ZoneSprite
  private readonly scale: number
  private readonly cosine: number
  private readonly sine: number
  private readonly shade: number
  private dx = 0
  private dy = 0
  readonly bounds: WorldBounds

  constructor(scene: ZoneScene, key: string, private readonly item: ZoneItem, night: boolean) {
    this.bounds = zoneStampBounds(item)
    this.scale = item.size / BOOM.unit
    this.cosine = Math.cos(item.angle) * this.scale
    this.sine = Math.sin(item.angle) * this.scale
    this.shade = this.scale * (night ? SHADOW.moon : 1)
    const part = (name: CranePart) => {
      const { w, h, scale } = CRANE_PARTS[name]
      const sprite = scene.add.image(item.x, item.y, key, name)
        .setDisplaySize(w * this.scale / scale, h * this.scale / scale)
        .setRotation(item.angle).setDepth(name === 'shadow' ? WORLD_RENDER_DEPTH.environmentScenery + CRANE_DEPTH_OFFSET : BASE_DEPTH)
      this.parts.push(sprite)
      return sprite
    }
    this.shadow = part('shadow')
    this.cargo = part('cargo')
    this.cables = part('cables')
    this.spreader = part('open')
    this.beam = part('beam')
    this.trolley = part('trolley')
    this.boom = part('boom')
    const camera = scene.cameras.main
    this.update(0, camera.scrollX + camera.width * HALF, camera.scrollY + camera.height * HALF)
  }

  setVisible(visible: boolean): void {
    if (visible === this.beam.visible) return
    for (const image of this.parts) image.setVisible(visible)
  }

  update(time: number, centerX: number, centerY: number): void {
    if (!this.beam.visible) return
    const { x, y, phase, size } = this.item
    const locked = this.pose.locked
    this.pose.sample(time, phase)
    if (locked !== this.pose.locked) this.spreader.setFrame(this.pose.locked ? 'closed' : 'open', false, false)

    // Project the highest steel outwards from the optical centre. Saturate
    // smoothly within 3.5% of the lot width, independent of zoom and DPI.
    const xDist = x - centerX, yDist = y - centerY
    const shift = PARALLAX * size / Math.sqrt(size * size + xDist * xDist + yDist * yDist)
    this.dx = xDist * shift
    this.dy = yDist * shift
    this.position(this.boom, 0, BOOM_CENTER, 1)
    this.position(this.beam, 0, YARD.rail, 1)
    this.position(this.trolley, this.pose.offset, YARD.rail, 1)
    this.moveLoad()
  }

  private position(sprite: ZoneSprite, x: number, y: number, height: number): void {
    sprite.setPosition(
      this.item.x + x * this.cosine - y * this.sine + this.dx * height,
      this.item.y + x * this.sine + y * this.cosine + this.dy * height,
    )
  }

  private moveLoad(): void {
    const { offset, lift, clearance } = this.pose
    const y = YARD.deck - lift * YARD.lift
    const head = lift + clearance / YARD.release
    const shadow = this.shade * (SHADOW.gap + lift * SHADOW.lift)
    this.shadow.setPosition(
      this.item.x + offset * this.cosine - YARD.deck * this.sine + SUN.x * shadow,
      this.item.y + offset * this.sine + YARD.deck * this.cosine + SUN.y * shadow,
    )
    this.position(this.cargo, offset, y, lift)
    this.position(this.spreader, offset, y - clearance, head)
    // Stretch the slings between the top trolley and the head. At contact
    // the load stays registered to its stack even at the edge of the view.
    const length = y - clearance - YARD.rail
    const dx = -length * this.sine + this.dx * (head - 1)
    const dy = length * this.cosine + this.dy * (head - 1)
    this.position(this.cables, offset, YARD.rail + length * HALF, (1 + head) * HALF)
    const { w, scale } = CRANE_PARTS.cables
    this.cables.setRotation(Math.atan2(-dx, dy)).setDisplaySize(w * this.scale / scale, Math.sqrt(dx * dx + dy * dy))
  }

  destroy(): void {
    for (const image of this.parts) image.destroy()
  }
}

/** One sheet for the route. Only cranes in the padded zone window own sprites. */
export class DockCranes {
  private readonly active = new Map<ZoneItem, DockCrane>()

  constructor(private readonly scene: ZoneScene, private readonly key: string, private readonly night: boolean) {
    register(scene, key, night)
  }

  bind(wanted: ReadonlySet<ZoneItem>): void {
    for (const [item, crane] of this.active) {
      if (wanted.has(item)) continue
      crane.destroy()
      this.active.delete(item)
    }
    for (const item of wanted) {
      if (item.crane && !this.active.has(item)) this.active.set(item, new DockCrane(this.scene, this.key, item, this.night))
    }
  }

  cull(inView: (bounds: WorldBounds) => boolean): void {
    for (const crane of this.active.values()) crane.setVisible(inView(crane.bounds))
  }

  update(time: number): void {
    const camera = this.scene.cameras.main
    const x = camera.scrollX + camera.width * HALF
    const y = camera.scrollY + camera.height * HALF
    for (const crane of this.active.values()) crane.update(time, x, y)
  }

  destroy(): void {
    for (const crane of this.active.values()) crane.destroy()
    this.active.clear()
    this.scene.textures.remove(this.key)
  }
}
