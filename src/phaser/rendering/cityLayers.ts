import { cityLayerFrame, cityLayerKey, hasCityLayer, paintCityLayer } from '@/presentation/environments/cityscape/cityRelief'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import type { ZoneItem } from '@/presentation/environments/zoneItem'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import type { ZoneScene, ZoneSprite } from './zoneRenderTypes'

const HALF = .5
const UNIT = 100
const SLOT = 128
const GUTTER = 2
const SIDE = SLOT - GUTTER - GUTTER
const NEAR = .72
const HEIGHT = .27

// Clear margins measured across all finishes, including the night spill.
// Leave at least two transparent texels inside each 124 px frame. The
// festival bulbs already reach that limit. Never read pixels during setup.
const HOUSE_INSETS: Readonly<Record<number, number>> = {
  0: 22, 1: 8, 2: 10, 3: 20, 4: 6, 5: 24, 6: 30, 7: 14, 8: 20, 9: 10, 10: 14, 11: 28,
}
const FREIGHT_INSETS: Readonly<Record<number, number>> = {
  0: 12, 1: 20, 2: 6, 3: 20, 4: 34, 5: 26, 6: 14, 7: 22, 8: 18, 9: 22, 10: 14, 11: 10,
}
const STREET_INSETS = { tree: 3, 'city-bench': 2, 'city-marina': 3 }

function clearMargin({ feature, variant }: ZoneItem): number {
  switch (feature) {
    case 'old-town-block': return HOUSE_INSETS[variant] ?? 0
    case 'freight-block': return FREIGHT_INSETS[variant] ?? 0
    case 'tree': case 'city-bench': case 'city-marina': return STREET_INSETS[feature]
    default: return 0
  }
}

interface Layer {
  readonly image: ZoneSprite
  readonly x: number
  readonly y: number
  readonly lift: number
  readonly falloff: number
  readonly bounds: WorldBounds
}

/** One copy of each visible finish per route. The fixed slot includes a
 * transparent border so rotating street furniture can't sample a neighbour. */
export function* prepareCityLayers(scene: ZoneScene, key: string, items: readonly ZoneItem[], night: boolean) {
  const variants = new Map<string, ZoneItem>()
  for (const item of items) variants.set(cityLayerKey(item), item)
  const columns = Math.ceil(Math.sqrt(variants.size))
  const { canvas, context } = createArtCanvas(columns * SLOT, Math.ceil(variants.size / columns) * SLOT)
  const cells: { name: string; left: number; top: number; inset: number }[] = []
  for (const [name, item] of variants) {
    const left = cells.length % columns * SLOT + GUTTER
    const top = Math.floor(cells.length / columns) * SLOT + GUTTER
    const { x, y, span } = cityLayerFrame(item)
    const scale = SIDE / span
    context.save()
    context.beginPath()
    context.rect(left, top, SIDE, SIDE)
    context.clip()
    context.setTransform(scale, 0, 0, scale, left + SIDE * HALF - x * scale, top + SIDE * HALF - y * scale)
    paintCityLayer(context, item, night)
    context.restore()
    cells.push({ name, left, top, inset: clearMargin(item) })
    yield
  }
  const texture = scene.textures.create(key, canvas)
  if (!texture) throw new Error('Could not register Cityscape upper layers')
  for (const { name, left, top, inset } of cells) {
    const size = SIDE - inset - inset
    const frame = texture.add(name, 0, left + inset, top + inset, size, size)
    if (!frame) {
      scene.textures.remove(key)
      throw new Error(`Missing Cityscape layer ${name}`)
    }
    if (inset) frame.setTrim(SIDE, SIDE, inset, inset, size, size)
  }
  return new CityLayers(scene, key)
}

class CityLayers {
  private readonly active = new Map<ZoneItem, Layer>()
  private lastX = NaN
  private lastY = NaN

  constructor(private readonly scene: ZoneScene, private readonly key: string) {}

  private create(item: ZoneItem): Layer {
    const frame = cityLayerFrame(item)
    const cos = Math.cos(item.angle), sin = Math.sin(item.angle)
    const scale = item.size / UNIT
    const x = item.x + (cos * frame.x - sin * frame.y) * scale
    const y = item.y + (sin * frame.x + cos * frame.y) * scale
    const size = frame.span * scale, lift = frame.lift * scale
    const extent = size * HALF * (Math.abs(cos) + Math.abs(sin)) + lift
    const image = this.scene.add.image(x, y, this.key, cityLayerKey(item))
      .setRotation(item.angle).setDisplaySize(size, size).setDepth(WORLD_RENDER_DEPTH.environmentScenery + HEIGHT)
    const bounds = { left: x - extent, top: y - extent, right: x + extent, bottom: y + extent }
    const distance = item.size * NEAR
    return { image, x, y, bounds, lift, falloff: distance * distance }
  }

  bind(wanted: ReadonlySet<ZoneItem>): void {
    for (const [item, layer] of this.active) {
      if (wanted.has(item)) continue
      layer.image.destroy()
      this.active.delete(item)
    }
    for (const item of wanted) {
      if (this.active.has(item) || !hasCityLayer(item)) continue
      this.active.set(item, this.create(item))
      this.lastX = NaN
    }
  }

  cull(inView: (bounds: WorldBounds) => boolean): void {
    for (const { image, bounds } of this.active.values()) {
      const visible = inView(bounds)
      if (image.visible === visible) continue
      image.setVisible(visible)
      if (visible) this.lastX = NaN
    }
  }

  update(): void {
    const camera = this.scene.cameras.main
    const cx = camera.scrollX + camera.width * HALF, cy = camera.scrollY + camera.height * HALF
    if (cx === this.lastX && cy === this.lastY) return
    this.lastX = cx
    this.lastY = cy
    for (const { image, x, y, lift, falloff } of this.active.values()) {
      if (!image.visible) continue
      const dx = x - cx, dy = y - cy
      const ratio = lift / Math.sqrt(dx * dx + dy * dy + falloff)
      image.setPosition(x + dx * ratio, y + dy * ratio)
    }
  }

  destroy(): void {
    for (const { image } of this.active.values()) image.destroy()
    this.active.clear()
    this.scene.textures.remove(this.key)
  }
}

export type { CityLayers }
