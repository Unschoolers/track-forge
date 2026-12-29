import { verifyDesertMotionCrops } from './desertMotionCrops'
import { TextureStroke } from '@/domain/editor/textureBrush'
import { KIDS_ZONE_KINDS, type ZoneKind } from '@/domain/track/sceneryZones'
import { PAINT_TILE_SIZE, type GrassMaterial } from '@/domain/track/texturePaint'
import { SceneryZoneRenderer } from '@/phaser/rendering/sceneryZoneRenderer'
import { DESERT_FEATURES, type DesertFeature, RESORTS } from '@/presentation/environments/desert/catalog'
import { GRASS_SCENERY } from '@/presentation/environments/grass'
import { loadCityPaintMaterials } from '@/presentation/environments/grassPaintMaterials'
import { MARINA } from '@/presentation/environments/marinaLayout'
import { createArtCanvas, loadEnvironmentBitmapArt } from '@/presentation/environments/meadowBitmapArt'
import { getSceneryBitmap, loadSceneryBitmapArt, propSpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import { paintTextureChunk } from '@/presentation/environments/texturePaint'
import { ZONE_ANIMATION_FRAMES } from '@/presentation/environments/zoneMotion'
import type { ZoneItem } from '@/presentation/environments/zonePlacement'
import { createZoneStamp, ZONE_STAMP_SCALE } from '@/presentation/environments/zoneStamps'
import { VEHICLE_VISUAL_SCALE } from '@/presentation/vehicleArtwork'
import { vehicleSkinBounds, vehicleSkinUrl } from '@/presentation/vehicleBitmapArt'
import { KIDS_ROOM_ZONES } from '@/presentation/environments/kidsRoom/zones'

import { environmentContract } from './environmentContract'
import { environmentRows } from './environmentAtlas'

export interface Frame {
  readonly canvas: HTMLCanvasElement
  readonly worldWidth: number
  readonly worldHeight: number
}

export interface AtlasStrip {
  readonly label: string
  readonly frames: readonly Frame[]
  readonly opaque?: boolean
  readonly repeats?: boolean
  readonly minimumSolidWorldArea?: number
}

export interface AtlasRow {
  readonly distinct?: boolean
  readonly label: string
  readonly day: readonly AtlasStrip[]
  readonly night: readonly AtlasStrip[]
}

export interface AtlasGroup {
  readonly label: string
  readonly city?: boolean
  readonly rows: readonly AtlasRow[]
}

type ZoneSpecimen = Pick<ZoneItem, 'feature' | 'size' | 'variant'> & { readonly label: string; readonly angle?: number }
type ZoneSample = { readonly label: string; readonly specimens: readonly ZoneSpecimen[] }

const HALF = .5
const BLOCK_SIZE = 116
const DESERT_SAMPLE = { outpost: 172, paddock: 146 }
const FOREST_SAMPLE = { birch: 76, pine: 100, outcrop: 92 }
function specimens(feature: ZoneItem['feature'], names: readonly string[], size = BLOCK_SIZE): ZoneSpecimen[] {
  return names.map((label, variant) => ({ label, feature, variant, size }))
}

function desertSpecimens(feature: DesertFeature, label: string, size: number): ZoneSpecimen[] {
  const names = feature === 'casino' ? RESORTS : Array.from({ length: DESERT_FEATURES[feature].count }, (_, index) => `${label} ${index + 1}`)
  return specimens(feature, names, size)
}

const PARK_SAMPLE_SIZE = 50
const FESTIVAL_SAMPLE_SIZE = 48
const TOY_SAMPLE = {
  sock: 98, yarn: 48, teddy: 82, pillow: 90, bricks: 110, blocks: 60, crayons: 52, book: 62,
  dinosaur: 83, top: 40, fan: 57, dinosaurFan: 54,
}

// The sample sizes sit inside the production recipes' world-size ranges.
const FARM_SIZE = { cow: 32, bale: 30, fruit: 60, cottage: 116, shelter: 144, hedge: 28 }
const ZONE_SAMPLES = {
  'kids-laundry': { label: 'Laundry toys', specimens: [
    ...specimens('kids-sock', ['Candy stripe', 'Ocean stripe', 'Fair Isle', 'Starry'], TOY_SAMPLE.sock),
    ...specimens('kids-yarn', ['Coral', 'Saffron', 'Teal', 'Lilac'], TOY_SAMPLE.yarn),
  ] },
  'kids-cozy': { label: 'Fort toys', specimens: [
    ...specimens('kids-teddy', ['Bear', 'Rabbit', 'Kitten', 'Puppy'], TOY_SAMPLE.teddy),
    ...specimens('kids-pillow', ['Stars', 'Gingham', 'Moon', 'Spots'], TOY_SAMPLE.pillow),
  ] },
  'kids-bricks': { label: 'Loose bricks', specimens: [
    ...specimens('kids-bricks', ['Pyramid', 'Fort', 'Spaceship', 'Stack'], TOY_SAMPLE.bricks),
    ...specimens('kids-blocks', ['Red letter blocks', 'Blue letter blocks', 'Ochre letter blocks', 'Lilac letter blocks'], TOY_SAMPLE.blocks),
  ] },
  'kids-crafts': { label: 'Art supplies', specimens: [
    ...specimens('kids-crayons', ['Warm wax', 'Sunny wax', 'Cool wax', 'Mixed wax'], TOY_SAMPLE.crayons),
    ...specimens('kids-book', ['Coral cover', 'Blue cover', 'Ochre cover', 'Lilac cover'], TOY_SAMPLE.book),
  ] },
  'kids-toys': { label: 'Railway toys', specimens: [
    ...specimens('kids-dinosaur', ['Green raptor', 'Ochre ceratopsian', 'Teal stegosaur', 'Violet longneck'], TOY_SAMPLE.dinosaur),
    ...specimens('kids-top', ['Red top', 'Blue top', 'Ochre top', 'Lilac top'], TOY_SAMPLE.top),
    ...specimens('kids-blocks', ['Coral number blocks', 'Blue number blocks', 'Ochre number blocks', 'Lilac number blocks'], TOY_SAMPLE.blocks),
  ] },
  'kids-bedtime': { label: 'Bedtime toys', specimens: [
    ...specimens('kids-pillow', ['Stars', 'Gingham', 'Moon', 'Spots'], TOY_SAMPLE.pillow),
    ...specimens('kids-book', ['Coral cover', 'Blue cover', 'Ochre cover', 'Lilac cover'], TOY_SAMPLE.book),
  ] },
  forest: { label: 'Forest', specimens: [
    ...specimens('birch', ['Silver birch', 'Golden birch', 'Green birch', 'Birch fringe'], FOREST_SAMPLE.birch),
  ] },
  'dark-forest': { label: 'Dark forest', specimens: [
    ...specimens('pine', ['Spruce', 'Blue spruce', 'Fir', 'Balsam fir'], FOREST_SAMPLE.pine),
  ] },
  rocky: { label: 'Rocky wilderness', specimens: [
    ...specimens('outcrop', ['Slate ledge', 'Granite', 'Folded ridge', 'Boulders'], FOREST_SAMPLE.outcrop),
    { label: 'Loose stones', feature: 'stones', size: 28, variant: 1 },
  ] },
  wetlands: { label: 'Wetlands', specimens: [
    { label: 'Reeds', feature: 'reeds', size: 44, variant: 1 },
    { label: 'Lily pads', feature: 'lilies', size: 36, variant: 2 },
  ] },
  pasture: { label: 'Pasture', specimens: [
    ...specimens('cow', ['Holstein', 'Chestnut', 'Caramel', 'Piebald'], FARM_SIZE.cow),
    ...specimens('hay-bale', ['Hay roll', 'Straw', 'Bales', 'Harvest'], FARM_SIZE.bale),
    ...specimens('farmstead', ['Dairy', 'Byre', 'Paddock', 'Grazing shed'], FARM_SIZE.shelter),
  ] },
  orchard: { label: 'Orchard', specimens: [
    ...specimens('fruit-tree', ['Apple', 'Pear', 'Cherry', 'Blossom'], FARM_SIZE.fruit),
    ...specimens('hedgerow', ['Clover', 'Daisies', 'Fern', 'Lupines'], FARM_SIZE.hedge),
  ] },
  'small-town': { label: 'Small Town', specimens: [
    ...specimens('cottage', ['Tile', 'Gable', 'Farmhouse', 'Dormers', 'Courtyard', 'Bay', 'Turret', 'Terrace'], FARM_SIZE.cottage),
    ...specimens('market', ['Farm stand', 'Market day', 'Produce stalls', 'Town square'], FARM_SIZE.cottage),
  ] },
  'city-old-town': { label: 'Old town', specimens: specimens('old-town-block', [
    'Tile roof', 'Mansard', 'Turret', 'Twin gables', 'Courtyard', 'Terrace', 'Cross gable', 'Corner house',
    'Bay window', 'Attached pair', 'Laundry terrace', 'Twin turrets',
  ]) },
  'city-downtown': { label: 'Commercial', specimens: specimens('downtown-block', ['Stepped tower', 'Glass atrium', 'Helipad', 'Solar roof', 'Triangle tower', 'Skybridge', 'Hotel pool', 'Broadcast mast']) },
  'city-industrial': { label: 'Industrial', specimens: specimens('freight-block', [
    'Container yard', 'Freight shed', 'Loader yard', 'Tank farm', 'Tug slipway', 'Cold store', 'Silos', 'Cable winch',
    'Scrapyard', 'Truck depot', 'Power station', 'Breakbulk yard',
  ]) },
  'city-park': { label: 'Pocket park', specimens: [
    ...specimens('city-bench', ['Wood bench', 'Flower bed', 'Painted bench', 'Picnic table'], PARK_SAMPLE_SIZE),
  ] },
  'desert-canyon': { label: 'Red Canyon', specimens: desertSpecimens('mesa', 'Mesa', 96) },
  'desert-oasis': { label: 'Oasis', specimens: desertSpecimens('palm', 'Palm', 68) },
  'desert-route': { label: 'Route 66', specimens: desertSpecimens('roadhouse', 'Roadhouse', DESERT_SAMPLE.outpost) },
  'desert-ghost': { label: 'Ghost Town', specimens: desertSpecimens('frontier', 'Frontier', DESERT_SAMPLE.outpost) },
  'desert-strip': { label: 'Casino Strip', specimens: desertSpecimens('casino', 'Casino', 176) },
  'desert-area': { label: 'Area 51', specimens: desertSpecimens('hangar', 'Hangar', DESERT_SAMPLE.outpost) },
} as const satisfies Record<Exclude<ZoneKind, 'spectators'>, ZoneSample>

type PlantingSample = { readonly label: string; readonly feature: ZoneItem['feature']; readonly size: number }
const PLANTING_SAMPLES: Partial<Record<ZoneKind, readonly PlantingSample[]>> = {
  forest: [
    { label: 'Oak crowns', feature: 'tree', size: 84 },
    { label: 'Fern fans', feature: 'shrub', size: 38 },
    { label: 'Woodland flowers', feature: 'flowers', size: 32 },
    { label: 'Fallen timber', feature: 'log', size: 46 },
  ],
  'dark-forest': [
    { label: 'Shaded crowns', feature: 'tree', size: 96 },
    { label: 'Dark undergrowth', feature: 'shrub', size: 35 },
    { label: 'Bluebells', feature: 'flowers', size: 26 },
    { label: 'Mossy deadwood', feature: 'log', size: 46 },
  ],
  rocky: [{ label: 'Glacial boulders', feature: 'boulder', size: 52 }],
  'city-old-town': [
    { label: 'Courtyard crowns', feature: 'tree', size: 65 },
    { label: 'Courtyard shrubs', feature: 'shrub', size: 28 },
  ],
  'city-downtown': [
    { label: 'Grate trees', feature: 'tree', size: 71 },
    { label: 'Clipped shrubs', feature: 'shrub', size: 24 },
  ],
  'city-industrial': [{ label: 'Rail-siding scrub', feature: 'shrub', size: 24 }],
  'city-park': [
    { label: 'Park crowns', feature: 'tree', size: 90 },
    { label: 'Park shrubs', feature: 'shrub', size: 34 },
    { label: 'Circular beds', feature: 'flowers', size: 33 },
  ],
  'desert-canyon': [{ label: 'Canyon sage', feature: 'shrub', size: 25 }],
  'desert-oasis': [
    { label: 'Oasis ferns', feature: 'shrub', size: 30 },
    { label: 'Oasis flowers', feature: 'flowers', size: 32 },
  ],
  'desert-route': [{ label: 'Roadside scrub', feature: 'shrub', size: 25 }],
  'desert-ghost': [{ label: 'Silver sage', feature: 'shrub', size: 25 }],
}

function plantingRows(kinds: readonly ZoneKind[]): AtlasRow[] {
  return kinds.flatMap(kind => {
    const samples = PLANTING_SAMPLES[kind] ?? []
    return samples.map(({ label, feature, size }) => {
      const frames = specimens(feature, ['I', 'II', 'III', 'IV'], size)
      return { label, distinct: true, day: zoneStrips(kind, frames, false), night: zoneStrips(kind, frames, true) }
    })
  })
}

const ROOM_SAMPLES = { compact: 117, large: 172, stand: 96, variants: 4 }

function roomLandmarkRows(): AtlasRow[] {
  return KIDS_ZONE_KINDS.map(kind => {
    const { full: label, thumbnail } = KIDS_ROOM_ZONES[kind]
    const sizes = kind === 'spectators' ? [ROOM_SAMPLES.stand] : [ROOM_SAMPLES.compact, ROOM_SAMPLES.large]
    const frames = sizes.flatMap(size => specimens(thumbnail,
      Array.from({ length: ROOM_SAMPLES.variants }, (_, variant) => `${size} WU · ${variant + 1}`), size))
    return { label, day: zoneStrips(kind, frames, false), night: zoneStrips(kind, frames, true) }
  })
}

const MARINA_SAMPLE = specimens('city-marina', ['Empty berth', 'Tug', 'Lighter and tug', 'Tug and lighter'], MARINA.size)
const CITY_FESTIVAL_SAMPLE = specimens('city-festival', ['Chequered', 'Service stall', 'Striped', 'Flag trim'], FESTIVAL_SAMPLE_SIZE)
const DESERT_PADDOCK_SAMPLE = desertSpecimens('paddock', 'Paddock', DESERT_SAMPLE.paddock)
const MATERIAL_DAB_RADIUS = 112
const MATERIAL_PREVIEW_RESOLUTION = 512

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
    frames: [square(createZoneStamp({ kind, ...specimen, angle: specimen.angle ?? 0 }, night, 0), specimen.size * ZONE_STAMP_SCALE)],
  }))
}

function staticZoneRows(kinds: readonly ZoneKind[]): AtlasRow[] {
  return kinds.filter(kind => kind !== 'spectators').map(kind => {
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
    renderer: { type: 1 },
    cameras: { main: { scrollX: 0, scrollY: 0, width: PREVIEW_VIEW_SIZE, height: PREVIEW_VIEW_SIZE, zoom: 1 } },
    add: {
      mesh2d() { throw new Error('Crowd poses must use the sprite atlas') },
      image: (_x, _y, _key, frame) => {
        const sprite = new MotionSprite(frame)
        sprites.push(sprite)
        return sprite
      },
    },
    textures: {
      create: (_key, canvas) => ({
        add: (...[name, _sourceIndex, x, y, width, height]) => {
          bitmaps.set(String(name), sliceFrame(canvas, x, y, width, height))
          return { setTrim() { throw new Error('Unexpected trimmed crowd frame') } }
        },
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

async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image()
  image.src = url
  await image.decode()
  return image
}

async function scaleCar(): Promise<Frame> {
  const car = await loadImage(vehicleSkinUrl('blue'))
  const { canvas, context } = createArtCanvas(car.naturalWidth, car.naturalHeight)
  context.drawImage(car, 0, 0)
  const bounds = vehicleSkinBounds('blue')
  return { canvas, worldWidth: bounds.width * VEHICLE_VISUAL_SCALE, worldHeight: bounds.height * VEHICLE_VISUAL_SCALE }
}

type Catalog = ReturnType<typeof environmentContract>

function materialPreview(environment: Catalog['environment'], id: GrassMaterial, label: string, night: boolean): AtlasStrip {
  const stroke = new TextureStroke({ material: id, radius: MATERIAL_DAB_RADIUS, opacity: 1 }, [])
  const center = PAINT_TILE_SIZE * HALF
  if (stroke.add({ x: center, y: center })) throw new Error('Could not sample material brush')
  const paint = requireValue(stroke.preview(), 'Missing material preview paint')
  const tile = requireValue(paint[0], 'Missing material preview tile')
  const { canvas, context } = createArtCanvas(MATERIAL_PREVIEW_RESOLUTION)
  paintTextureChunk(context, tile, MATERIAL_PREVIEW_RESOLUTION, night, { paint, environment })
  return { label, frames: [square(canvas, PAINT_TILE_SIZE)] }
}

function materialRows({ environment, materials }: Catalog): AtlasRow[] {
  return materials.map(({ id, label }) => ({
    label, day: [materialPreview(environment, id, label, false)], night: [materialPreview(environment, id, label, true)],
  }))
}

function spectatorGroup(): AtlasGroup {
  const dayCrowds = crowdStrips(false)
  const nightCrowds = crowdStrips(true)
  return { label: 'Spectators', rows: dayCrowds.map((day, index) => ({
    label: day.label, day: [day], night: [requireValue(nightCrowds[index], `Missing night variant for ${day.label}`)],
  })) }
}

function zoneRows({ zones, environment }: Catalog) {
  if (environment === 'desert') return [...staticZoneRows(zones).map(row => ({ ...row, distinct: true })), ...plantingRows(zones), {
    label: 'Rally Camp', distinct: true, day: zoneStrips('spectators', DESERT_PADDOCK_SAMPLE, false), night: zoneStrips('spectators', DESERT_PADDOCK_SAMPLE, true),
  }]
  const rows = [...staticZoneRows(zones), ...plantingRows(zones)]
  if (environment === 'kids-room') {
    rows.push(...roomLandmarkRows())
    const fans = [...specimens('kids-teddy', ['Bear', 'Rabbit'], TOY_SAMPLE.fan), ...specimens('kids-dinosaur', ['Raptor fan', 'Ceratopsian fan', 'Stegosaur fan', 'Longneck fan'], TOY_SAMPLE.dinosaurFan)]
    rows.push({ label: 'Toy spectators', distinct: true, day: zoneStrips('spectators', fans, false), night: zoneStrips('spectators', fans, true) })
  }
  if (environment === 'cityscape') {
    rows.push({ label: 'Harbor', day: zoneStrips('city-industrial', MARINA_SAMPLE, false), night: zoneStrips('city-industrial', MARINA_SAMPLE, true) })
    rows.push({ label: 'Race festival', day: zoneStrips('spectators', CITY_FESTIVAL_SAMPLE, false), night: zoneStrips('spectators', CITY_FESTIVAL_SAMPLE, true) })
  }
  return rows
}

export async function loadAtlasCatalog(id?: string): Promise<{ readonly groups: readonly AtlasGroup[]; readonly car: Frame }> {
  const contract = id === undefined ? undefined : environmentContract(id)
  const [, car] = await Promise.all([loadSceneryBitmapArt(), scaleCar(), contract ? loadEnvironmentBitmapArt() : loadCityPaintMaterials(loadImage)])
  if (contract) {
    if (contract.environment === 'desert') verifyDesertMotionCrops()
    const rows = [...environmentRows(contract), ...materialRows(contract), ...zoneRows(contract)]
    const groups: AtlasGroup[] = [{ label: contract.environment, rows }]
    if (contract.environment !== 'kids-room' && contract.zones.includes('spectators')) groups.push(spectatorGroup())
    return { car, groups }
  }
  const city = environmentContract('cityscape')
  return { car, groups: [
    { label: 'Meadow zones', rows: zoneRows(environmentContract('grass')) },
    { label: 'City materials', city: true, rows: materialRows(city) },
    { label: 'City districts', city: true, rows: zoneRows(city) },
    spectatorGroup(),
    { label: 'Placed scenery', rows: [{ label: 'Meadow props', day: placedScenery(false), night: placedScenery(true) }] },
  ] }
}
