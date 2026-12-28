import { ZONE_KINDS, type ZoneKind } from '@/domain/track/sceneryZones'
import { SceneryZoneRenderer } from '@/phaser/rendering/sceneryZoneRenderer'
import { GRASS_SCENERY } from '@/presentation/environments/grass'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { getSceneryBitmap, loadSceneryBitmapArt, propSpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import { ZONE_ANIMATION_FRAMES } from '@/presentation/environments/zoneMotion'
import type { ZoneItem } from '@/presentation/environments/zonePlacement'
import { createZoneStamp, ZONE_STAMP_SCALE } from '@/presentation/environments/zoneStamps'
import { VEHICLE_VISUAL_SCALE } from '@/presentation/vehicleArtwork'
import { vehicleSkinBounds, vehicleSkinUrl } from '@/presentation/vehicleBitmapArt'

export interface Frame {
  readonly canvas: HTMLCanvasElement
  readonly worldWidth: number
  readonly worldHeight: number
}

export interface AtlasStrip {
  readonly label: string
  readonly frames: readonly Frame[]
  readonly repeats?: boolean
  readonly minimumSolidWorldArea?: number
}

export interface AtlasRow {
  readonly label: string
  readonly day: readonly AtlasStrip[]
  readonly night: readonly AtlasStrip[]
}

export interface AtlasGroup {
  readonly label: string
  readonly rows: readonly AtlasRow[]
}

type ZoneSpecimen = Pick<ZoneItem, 'feature' | 'size' | 'variant'> & { readonly label: string }
type ZoneSample = { readonly label: string; readonly specimens: readonly ZoneSpecimen[] }

// The sample sizes sit inside the production recipes' world-size ranges.
const ZONE_SAMPLES = {
  forest: { label: 'Forest', specimens: [
    { label: 'Spring canopy', feature: 'tree', size: 84, variant: 3 },
    { label: 'Wildflowers', feature: 'flowers', size: 32, variant: 0 },
    { label: 'Fallen log', feature: 'log', size: 46, variant: 2 },
  ] },
  'dark-forest': { label: 'Dark forest', specimens: [
    { label: 'Mature canopy', feature: 'tree', size: 94, variant: 2 },
    { label: 'Undergrowth', feature: 'shrub', size: 35, variant: 1 },
  ] },
  rocky: { label: 'Rocky wilderness', specimens: [
    { label: 'Mossy boulder', feature: 'boulder', size: 52, variant: 0 },
    { label: 'Loose stones', feature: 'stones', size: 28, variant: 1 },
  ] },
  wetlands: { label: 'Wetlands', specimens: [
    { label: 'Reeds', feature: 'reeds', size: 44, variant: 1 },
    { label: 'Lily pads', feature: 'lilies', size: 36, variant: 2 },
  ] },
} as const satisfies Record<Exclude<ZoneKind, 'spectators'>, ZoneSample>

const CROWD_VARIANT_COUNT = 4
const CROWD_VARIANTS = Array.from({ length: CROWD_VARIANT_COUNT }, (_, variant) => variant)
const CROWD_WORLD_SIZE = 70
// At this scale the original crowds cover at most 518 solid square units.
// The larger artwork covers at least 895 across all poses and both lighting modes.
const CROWD_MIN_SOLID_WORLD_AREA = 720
const POSE_INTERVAL_MS = 180
const PREVIEW_ORIGIN = 64
const PREVIEW_VIEW_SIZE = 128
const PLACED_PROPS = ['grass-wildflowers', 'grass-log'] as const
const DIAMETER_PER_RADIUS = 2

function requireValue<T>(value: T | null | undefined, message: string): T {
  if (value === undefined || value === null) throw new Error(message)
  return value
}

function square(canvas: HTMLCanvasElement, worldSize: number): Frame {
  return { canvas, worldWidth: worldSize, worldHeight: worldSize }
}

function zoneStrips(kind: ZoneKind, specimens: readonly ZoneSpecimen[], night: boolean): AtlasStrip[] {
  return specimens.map(specimen => ({
    label: specimen.label,
    frames: [square(createZoneStamp({ kind, ...specimen, angle: 0 }, night, 0), specimen.size * ZONE_STAMP_SCALE)],
  }))
}

function staticZoneRows(): AtlasRow[] {
  return ZONE_KINDS.filter(kind => kind !== 'spectators').map(kind => {
    const sample = ZONE_SAMPLES[kind]
    return { label: sample.label, day: zoneStrips(kind, sample.specimens, false), night: zoneStrips(kind, sample.specimens, true) }
  })
}

function sliceFrame(source: HTMLCanvasElement, x: number, y: number, width: number, height: number): HTMLCanvasElement {
  if (x < 0 || y < 0 || x + width > source.width || y + height > source.height) {
    throw new Error('A crowd frame extends beyond the race atlas')
  }
  const { canvas, context } = createArtCanvas(width, height)
  context.drawImage(source, x, y, width, height, 0, 0, width, height)
  return canvas
}

class MotionSprite {
  visible = true
  width = 0
  height = 0

  constructor(public frame: string) {}

  setDisplaySize(width: number, height: number): this { this.width = width; this.height = height; return this }
  setRotation(): this { return this }
  setDepth(): this { return this }
  setVisible(visible: boolean): this { this.visible = visible; return this }
  setTexture(_key: string, frame: string): this { this.frame = frame; return this }
  setPosition(): this { return this }
  setFrame(frame: string): void { this.frame = frame }
  destroy(): void {}
}

/** Read the production atlas frames and sprite size from its texture and image ports. */
function crowdStrips(night: boolean): AtlasStrip[] {
  const bitmaps = new Map<string, HTMLCanvasElement>()
  const sprites: MotionSprite[] = []
  const renderer = new SceneryZoneRenderer({
    cameras: { main: { scrollX: 0, scrollY: 0, width: PREVIEW_VIEW_SIZE, height: PREVIEW_VIEW_SIZE, zoom: 1 } },
    add: { image: (_x, _y, _key, frame) => {
      const sprite = new MotionSprite(frame)
      sprites.push(sprite)
      return sprite
    } },
    textures: {
      create: (_key, canvas) => ({
        add: (...[name, _sourceIndex, x, y, width, height]) => bitmaps.set(String(name), sliceFrame(canvas, x, y, width, height)),
      }),
      remove: () => bitmaps.clear(),
    },
  })
  renderer.render(CROWD_VARIANTS.map((variant): ZoneItem => ({
    x: PREVIEW_ORIGIN, y: PREVIEW_ORIGIN, kind: 'spectators', feature: 'crowd', size: CROWD_WORLD_SIZE, angle: 0, variant, phase: 0,
  })), night, true)
  renderer.updateWindow({ left: 0, top: 0, right: PREVIEW_VIEW_SIZE, bottom: PREVIEW_VIEW_SIZE })
  const ticks = Array.from({ length: ZONE_ANIMATION_FRAMES + 1 }, (_, step) => {
    renderer.update(step * POSE_INTERVAL_MS)
    return sprites.map(sprite => sprite.frame)
  })
  const strips = sprites.map((sprite, index): AtlasStrip => ({
    label: `Crowd ${index + 1}`,
    repeats: ticks.at(-1)?.[index] === ticks[0]?.[index],
    minimumSolidWorldArea: CROWD_MIN_SOLID_WORLD_AREA,
    frames: ticks.slice(0, ZONE_ANIMATION_FRAMES).map(keys => ({
      canvas: requireValue(bitmaps.get(keys[index] ?? ''), `Missing crowd pose ${keys[index]}`),
      worldWidth: sprite.width,
      worldHeight: sprite.height,
    })),
  }))
  renderer.destroy()
  if (strips.length !== CROWD_VARIANTS.length) throw new Error('Some crowd variants are missing from the pose atlas')
  return strips
}

function placedScenery(night: boolean): AtlasStrip[] {
  return PLACED_PROPS.map(kind => ({
    label: GRASS_SCENERY[kind].label,
    frames: [square(requireValue(getSceneryBitmap(propSpriteKind(kind, 1), night), `Missing ${kind} artwork`), GRASS_SCENERY[kind].radius * DIAMETER_PER_RADIUS)],
  }))
}

async function scaleCar(): Promise<Frame> {
  const car = new Image()
  car.src = vehicleSkinUrl('blue')
  await car.decode()
  const { canvas, context } = createArtCanvas(car.naturalWidth, car.naturalHeight)
  context.drawImage(car, 0, 0)
  const bounds = vehicleSkinBounds('blue')
  return { canvas, worldWidth: bounds.width * VEHICLE_VISUAL_SCALE, worldHeight: bounds.height * VEHICLE_VISUAL_SCALE }
}

export async function loadAtlasCatalog(): Promise<{ readonly groups: readonly AtlasGroup[]; readonly car: Frame }> {
  const [, car] = await Promise.all([loadSceneryBitmapArt(), scaleCar()])
  const dayCrowds = crowdStrips(false)
  const nightCrowds = crowdStrips(true)
  return { car, groups: [
    { label: 'Meadow zones', rows: staticZoneRows() },
    { label: 'Spectators', rows: dayCrowds.map((day, index) => ({
      label: day.label, day: [day], night: [requireValue(nightCrowds[index], `Missing night variant for ${day.label}`)],
    })) },
    { label: 'Placed scenery', rows: [{ label: 'Meadow props', day: placedScenery(false), night: placedScenery(true) }] },
  ] }
}
