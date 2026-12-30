import { drawDesertTop } from './desert/art'
import { type DesertFeature, isDesertFeature, isOutpost } from './desert/catalog'
import { drawHabitatTop } from './meadowHabitatArt'
import { drawDarkTop, drawTreeTop } from './meadow/woodlandCrown'
import { createArtCanvas } from './meadowBitmapArt'
import { desertSheet } from './sceneryBitmapArt'
import type { ZoneItem } from './zoneItem'
import { zonePlantingProfile } from './zonePlantingProfiles'

type Feature = DesertFeature | 'tree' | 'pine' | 'birch'
export type RaisedItem = ZoneItem & { readonly feature: Feature }
export function isRaised(item: ZoneItem): item is RaisedItem {
  const { feature } = item
  return feature === 'tree' || feature === 'pine' || feature === 'birch' || isDesertFeature(feature)
}

// Bounds in the 100-unit stamp. Keep room for local shadows but leave all
// ground lighting and entrances in the static layer.
export const TOPS = {
  mesa:      { width: 114, height: 114, centerY:  0, pixels: 1.5, lift: .096 },
  palm:      { width:  96, height:  96, centerY:  0, pixels: 1.5, lift: .19 },
  pine:      { width: 124, height: 124, centerY:  0, pixels: 1.5, lift: .22 },
  birch:     { width: 124, height: 124, centerY:  0, pixels: 1.5, lift: .17 },
  tree:      { width: 124, height: 124, centerY:  0, pixels: 2,   lift: .20 },
  casino:    { width: 100, height:  98, centerY: -4, pixels: 2,   lift: .215 },
  roadhouse: { width:  76, height:  76, centerY:  0, pixels: 2,   lift: .105 },
  frontier:  { width:  70, height:  68, centerY: -4, pixels: 2,   lift: .12 },
  hangar:    { width:  76, height:  64, centerY: -2, pixels: 2,   lift: .135 },
  paddock:   { width:  64, height:  58, centerY: -4, pixels: 2,   lift: .086 },
} as const satisfies Record<Feature, object>

export const FACADES = { casino: 0, roadhouse: 1, frontier: 2, hangar: 3, paddock: 4 } as const
const WALL = { width: 192, height: 40, inset: 3, source: 256, band: 51 }
const GAP = 2
const MAX_SIDE = 2048
const HALF = .5

export function reliefKey({ feature, variant, finish, kind }: RaisedItem): string {
  const color = isDesertFeature(feature) ? finish : kind === 'dark-forest' ? kind : zonePlantingProfile(kind).bed
  return `top:${feature}:${variant}:${color ?? 0}`
}

export function wallKey(feature: keyof typeof FACADES, shade: boolean) {
  return `${feature}:${shade}`
}

interface Slot {
  readonly key: string
  readonly w: number
  readonly h: number
  readonly paint: (context: CanvasRenderingContext2D) => void
}

function wallSlot(feature: keyof typeof FACADES, shade: boolean, night: boolean): Slot {
  const { width, height, inset, source, band } = WALL
  return {
    key: wallKey(feature, shade), w: width, h: height,
    paint(ctx) {
      ctx.drawImage(desertSheet('walls'), inset, FACADES[feature] * band + inset,
        source - inset - inset, band - inset - inset, 0, 0, width, height)
      if (night) {
        ctx.globalCompositeOperation = 'multiply'
        ctx.fillStyle = feature === 'casino' ? '#cfb1f6' : '#717dbe'
        ctx.fillRect(0, 0, width, height)
      }
      if (shade) {
        ctx.globalCompositeOperation = 'source-over'
        ctx.fillStyle = '#08132e7d'
        ctx.fillRect(0, 0, width, height)
      }
    },
  }
}

function paintTop(ctx: CanvasRenderingContext2D, item: RaisedItem, night: boolean): void {
  const { feature, kind, variant } = item
  if (isDesertFeature(feature)) drawDesertTop(ctx, { ...item, feature }, night)
  else if (kind === 'dark-forest') drawDarkTop(ctx, feature, variant, night, 0)
  else if (feature === 'tree') drawTreeTop(ctx, variant, zonePlantingProfile(kind), night, 0)
  else drawHabitatTop(ctx, feature, variant, night)
}

function topSlot(item: RaisedItem, night: boolean): Slot {
  const { width, height, pixels, centerY } = TOPS[item.feature]
  return {
    key: reliefKey(item), w: width * pixels, h: height * pixels,
    paint(ctx) {
      ctx.scale(pixels, pixels)
      ctx.translate(width * HALF, height * HALF - centerY)
      paintTop(ctx, item, night)
    },
  }
}

function shelves(slots: Slot[], limit: number) {
  let x = 0, y = 0, height = 0, width = 0
  const frames = []
  for (const { key, paint, w, h } of slots) {
    if (x + w > limit) {
      x = 0
      y = height + GAP
    }
    frames.push({ key, paint, x, y, w, h })
    width = Math.max(width, x + w)
    height = Math.max(height, y + h)
    x += w + GAP
  }
  return { width, height, frames }
}

/** One frame per used variant and pigment, independent of position, heading
 * and animation phase. Try whole columns for a compact page. */
export function reliefLayout(items: readonly RaisedItem[], night: boolean) {
  const unique = new Map<string, Slot>()
  for (const item of items) {
    if (unique.has(reliefKey(item))) continue
    const { feature } = item
    unique.set(reliefKey(item), topSlot(item, night))
    if (feature !== 'casino' && !isOutpost(feature)) continue
    for (const shade of [true, false]) unique.set(wallKey(feature, shade), wallSlot(feature, shade, night))
  }
  const slots = [...unique.values()].sort((a, b) => b.h - a.h)
  if (!slots.length) throw new Error('Empty scenery relief atlas')
  const stride = Math.max(...slots.map(({ w }) => w)) + GAP
  let best = shelves(slots, MAX_SIDE)
  for (let width = stride; width < MAX_SIDE; width += stride) {
    const layout = shelves(slots, width)
    if (layout.height <= MAX_SIDE && layout.width * layout.height < best.width * best.height) best = layout
  }
  if (best.height > MAX_SIDE) throw new Error('Scenery relief atlas exceeds the mobile texture limit')
  return best
}

interface Frame { u: number; v: number; w: number; h: number }
export interface ReliefSheet { canvas: HTMLCanvasElement; frame: (key: string) => Frame }

export function* reliefAtlas(items: readonly RaisedItem[], night: boolean): Generator<void, ReliefSheet> {
  const { width, height, frames } = reliefLayout(items, night)
  const { canvas, context } = createArtCanvas(width, height)
  const regions = new Map<string, Frame>()
  for (const { key, paint, x, y, w, h } of frames) {
    context.save()
    context.beginPath()
    context.rect(x, y, w, h)
    context.clip()
    context.translate(x, y)
    paint(context)
    context.restore()
    regions.set(key, { u: (x + HALF) / width, v: (y + HALF) / height, w: (w - 1) / width, h: (h - 1) / height })
    yield
  }
  return { canvas, frame(key) {
    const frame = regions.get(key)
    if (!frame) throw new Error(`Missing relief frame ${key}`)
    return frame
  } }
}
