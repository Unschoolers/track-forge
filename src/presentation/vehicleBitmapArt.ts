import { factoryPaintId } from '@/domain/progression/paintColors'
import type { StudioContent, StudioLightAnchors } from '@/domain/contentStudio/catalog'
import { isStudioSkinId, parseStudioSkinId, type BundledVehicleSkinId, type StudioSkinId, type VehicleSkinId } from '@/domain/progression/vehicleSkinId'
import { createPaintedVehicleBitmap, registerPaintSource } from './vehiclePaintArt'
import { MONSTER_TRUCK_SKIN_ID, SLEIGH_SKIN_ID, VEHICLE_SKIN_FEATURES, VINTAGE_SKIN_ID } from '@/domain/progression/vehicleSkins'
import { CAR_IDS, type CarId } from '@/domain/model'
import blueUrl from '@/assets/vehicles/blue.webp?url&no-inline'
import redUrl from '@/assets/vehicles/red.webp?url&no-inline'
import greenUrl from '@/assets/vehicles/green.webp?url&no-inline'
import yellowUrl from '@/assets/vehicles/yellow.webp?url&no-inline'
import blueKey from '@/assets/vehicles/blue-key.webp?url&no-inline'
import blueMask from '@/assets/vehicles/blue-mask.webp?url&no-inline'
import redKey from '@/assets/vehicles/red-key.webp?url&no-inline'
import redMask from '@/assets/vehicles/red-mask.webp?url&no-inline'
import greenKey from '@/assets/vehicles/green-key.webp?url&no-inline'
import greenMask from '@/assets/vehicles/green-mask.webp?url&no-inline'
import yellowKey from '@/assets/vehicles/yellow-key.webp?url&no-inline'
import yellowMask from '@/assets/vehicles/yellow-mask.webp?url&no-inline'
import vintageUrl from '@/assets/vehicles/yellow-vintage.webp?url&no-inline'
import monsterTruckUrl from '@/assets/vehicles/green-monster-truck.webp?url&no-inline'
import sleighUrl from '../assets/seasonal/winter-legends-2026/car/santas-sleigh.webp?url&no-inline'
import vintageKey from '@/assets/vehicles/yellow-vintage-key.webp?url&no-inline'
import vintageMask from '@/assets/vehicles/yellow-vintage-mask.webp?url&no-inline'
import truckKey from '@/assets/vehicles/green-monster-truck-key.webp?url&no-inline'
import truckMask from '@/assets/vehicles/green-monster-truck-mask.webp?url&no-inline'
import blueNormal from '@/assets/normal-maps/vehicles/blue.png?url&no-inline'
import redNormal from '@/assets/normal-maps/vehicles/red.png?url&no-inline'
import greenNormal from '@/assets/normal-maps/vehicles/green.png?url&no-inline'
import yellowNormal from '@/assets/normal-maps/vehicles/yellow.png?url&no-inline'
import yellowVintageNormal from '@/assets/normal-maps/vehicles/yellow-vintage.png?url&no-inline'
import greenMonsterTruckNormal from '@/assets/normal-maps/vehicles/green-monster-truck.png?url&no-inline'
import sleighNormal from '@/assets/normal-maps/seasonal/winter-legends-2026/car/santas-sleigh.png?url&no-inline'

const VINTAGE_PIXELS = [768, 348] as const
export const VINTAGE_BITMAP_URL = vintageUrl

export type VehicleNormalKey = CarId | 'vintage' | typeof MONSTER_TRUCK_SKIN_ID | typeof SLEIGH_SKIN_ID
export interface VehicleNormalDescriptor {
  readonly key: VehicleNormalKey
  readonly url: string
}

/** Cropped transparent source pixels; the original world-space length is retained. */
export const STOCK_VEHICLE_ART = {
  blue: { url: blueUrl, keyUrl: blueKey, maskUrl: blueMask, normal: { key: 'blue', url: blueNormal }, pixels: [768, 374], length: 42, centerX: 1 },
  red: { url: redUrl, keyUrl: redKey, maskUrl: redMask, normal: { key: 'red', url: redNormal }, pixels: [768, 324], length: 45, centerX: 0.5 },
  green: { url: greenUrl, keyUrl: greenKey, maskUrl: greenMask, normal: { key: 'green', url: greenNormal }, pixels: [768, 448], length: 36, centerX: 0 },
  yellow: { url: yellowUrl, keyUrl: yellowKey, maskUrl: yellowMask, normal: { key: 'yellow', url: yellowNormal }, pixels: [768, 363], length: 49, centerX: -0.5 },
} as const satisfies Record<CarId, { url: string; keyUrl: string; maskUrl: string; normal: VehicleNormalDescriptor; pixels: readonly [number, number]; length: number; centerX: number }>

export function vehicleBitmapUrl(car: CarId, vintage = false): string {
  return car === 'yellow' && vintage ? vintageUrl : STOCK_VEHICLE_ART[car].url
}

export function vehicleBitmapBounds(car: CarId, vintage = false): { x: number; y: number; width: number; height: number } {
  const { pixels, length, centerX } = STOCK_VEHICLE_ART[car]
  const height = length * (car === 'yellow' && vintage ? VINTAGE_PIXELS[1] / VINTAGE_PIXELS[0] : pixels[1] / pixels[0])
  return { x: centerX - length / 2, y: -height / 2, width: length, height }
}

let artwork: ReadonlyMap<CarId, HTMLImageElement> | undefined
let loading: Promise<void> | undefined
const seasonalArtwork = new Map<BundledVehicleSkinId, HTMLImageElement>()
export function getVintageBitmap(): HTMLImageElement | undefined { return seasonalArtwork.get(VINTAGE_SKIN_ID) }
/** Shared image decoding contract for stock and seasonal artwork. */
function decodeVehicleBitmap(url: string, pixels: readonly [number, number], label: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    const [width, height] = pixels
    image.onload = () => {
      if (image.naturalWidth !== width || image.naturalHeight !== height) {
        reject(new Error(`Unexpected vehicle artwork dimensions for ${label}`))
        return
      }
      resolve(image)
    }
    image.onerror = () => reject(new Error(`Could not load vehicle artwork for ${label}`))
    image.src = url
  })
}

async function loadSeasonalBitmaps(): Promise<void> {
  const ids = Object.keys(SEASONAL_VEHICLE_ART) as BundledVehicleSkinId[]
  await Promise.all(ids.map(async id => {
    const { url, pixels, keyUrl, maskUrl } = SEASONAL_VEHICLE_ART[id]
    const [factory, source, mask] = await Promise.all([
      decodeVehicleBitmap(url, pixels, id),
      keyUrl ? decodeVehicleBitmap(keyUrl, pixels, id) : undefined,
      maskUrl ? decodeVehicleBitmap(maskUrl, pixels, id) : undefined,
    ])
    registerPaintSource(factory, source ?? factory, mask)
    seasonalArtwork.set(id, factory)
  }))
}

/** Register authored panel masks before exposing any stock artwork to the renderer. */
async function loadStockBitmap(car: CarId): Promise<readonly [CarId, HTMLImageElement]> {
  const { url, keyUrl, maskUrl, pixels } = STOCK_VEHICLE_ART[car]
  const [factory, source, mask] = await Promise.all([
    decodeVehicleBitmap(url, pixels, car),
    decodeVehicleBitmap(keyUrl, pixels, `${car} paint source`),
    decodeVehicleBitmap(maskUrl, pixels, `${car} paint mask`),
  ])
  registerPaintSource(factory, source, mask)
  return [car, factory]
}

/** Decode and validate once at startup, before either presentation can paint. */
export function loadVehicleBitmapArt(): Promise<void> {
  loading ??= Promise.all(CAR_IDS.map(loadStockBitmap)).then(async images => {
    await loadSeasonalBitmaps()
    artwork = new Map(images)
  })
  return loading
}

/** Undefined only before boot, allowing isolated vector geometry tests. */
export function getVehicleBitmap(car: CarId): HTMLImageElement | undefined {
  if (!artwork) return undefined
  const image = artwork.get(car)
  if (!image) throw new Error(`Missing vehicle artwork for ${car}`)
  return image
}

export interface SeasonalVehicleBitmap {
  readonly id: VehicleSkinId
  readonly car: CarId
  readonly bitmap: HTMLImageElement
  readonly bounds: ReturnType<typeof vehicleBitmapBounds>
}

/** Skin artwork preserves the stock center and the source image's aspect ratio. */
function seasonalBounds(car: CarId, pixels: readonly [number, number], visualScale: number): ReturnType<typeof vehicleBitmapBounds> {
  const stock = vehicleBitmapBounds(car)
  const width = stock.width * visualScale
  const height = width * pixels[1] / pixels[0]
  return { x: stock.x + (stock.width - width) / 2, y: -height / 2, width, height }
}

function seasonalAdapter(id: BundledVehicleSkinId, art: { url: string; keyUrl?: string; maskUrl?: string }, pixels: readonly [number, number], normal: VehicleNormalDescriptor, visualScale = 1) {
  return { ...art, pixels, normal, bitmap: () => seasonalArtwork.get(id), bounds: () => seasonalBounds(VEHICLE_SKIN_FEATURES[id].definition.car, pixels, visualScale) }
}

const MONSTER_TRUCK_VISUAL_SCALE = 1.4

/** One exhaustive artwork adapter map shared by real and preview rendering. */
export const SEASONAL_VEHICLE_ART = {
  [VINTAGE_SKIN_ID]: seasonalAdapter(VINTAGE_SKIN_ID, { url: vintageUrl, keyUrl: vintageKey, maskUrl: vintageMask }, VINTAGE_PIXELS, { key: 'vintage', url: yellowVintageNormal }),
  // Rails span 75% of the source canvas. Match the visible length to stock Green.
  [SLEIGH_SKIN_ID]: seasonalAdapter(SLEIGH_SKIN_ID, { url: sleighUrl }, [768, 389], { key: SLEIGH_SKIN_ID, url: sleighNormal }, 4 / 3),
  [MONSTER_TRUCK_SKIN_ID]: seasonalAdapter(MONSTER_TRUCK_SKIN_ID, { url: monsterTruckUrl, keyUrl: truckKey, maskUrl: truckMask }, [768, 611], { key: MONSTER_TRUCK_SKIN_ID, url: greenMonsterTruckNormal }, MONSTER_TRUCK_VISUAL_SCALE),
} satisfies Record<BundledVehicleSkinId, ReturnType<typeof seasonalAdapter>>

/** All normal textures are derived from the same descriptors used to select body artwork. */
export const VEHICLE_NORMAL_MAPS: readonly VehicleNormalDescriptor[] = [
  ...CAR_IDS.map(car => STOCK_VEHICLE_ART[car].normal),
  ...Object.values(SEASONAL_VEHICLE_ART).map(art => art.normal),
]

export function seasonalVehicleBitmap(id: VehicleSkinId | undefined): SeasonalVehicleBitmap | undefined {
  if (id === undefined) return undefined
  if (isStudioSkinId(id)) return studioArt.get(id)
  const adapter = SEASONAL_VEHICLE_ART[id]
  const bitmap = adapter.bitmap()
  if (!bitmap) throw new Error(`Seasonal vehicle artwork is not loaded: ${id}`)
  return { id, car: VEHICLE_SKIN_FEATURES[id].definition.car, bitmap, bounds: adapter.bounds() }
}

interface StudioArt extends SeasonalVehicleBitmap {
  readonly source: HTMLImageElement
  readonly mask: HTMLImageElement | undefined
  readonly lights?: StudioLightAnchors | undefined
}

const studioArt = new Map<StudioSkinId, StudioArt>()

/** Decode a verified, immutable revision before exposing any part of it to the render loop. */
export async function registerStudioVehicleArt(id: StudioSkinId, content: StudioContent): Promise<void> {
  const ref = parseStudioSkinId(id)
  const { artwork: upload, car } = content
  if (ref?.id !== content.id || ref.car !== car || content.kind !== 'vehicle-skin' || upload.type !== 'upload') {
    throw new Error('Mismatched Studio vehicle artwork')
  }
  if (studioArt.has(id)) return
  const pixels = [upload.width, upload.height] as const
  const source = await decodeVehicleBitmap(upload.dataUrl, pixels, id)
  let bitmap = source
  const paintMask = upload.paintMask ? await decodeVehicleBitmap(upload.paintMask, pixels, id) : undefined
  if (paintMask) {
    const factory = createPaintedVehicleBitmap(source, { car, paint: factoryPaintId(car), finish: 'matte' }, { paintMask })
    bitmap = await decodeVehicleBitmap(factory.toDataURL('image/png'), pixels, id)
  }
  registerPaintSource(bitmap, source, paintMask)
  studioArt.set(id, { id, car, bitmap, source, mask: paintMask, bounds: seasonalBounds(car, pixels, 1), lights: content.lights })
  artworkDescriptors.get(car)?.delete(id)
}

export function studioVehicleArt(car: CarId, skin: StudioSkinId): StudioArt | undefined {
  const entry = studioArt.get(skin)
  return entry?.car === car ? entry : undefined
}

/** Factory artwork, authored paint resources and normal geometry for one body. */
interface VehicleArtworkResources {
  readonly car: CarId
  readonly factoryUrl: string
  readonly bitmap: HTMLImageElement | undefined
  readonly pixels: readonly [number, number]
  readonly paintSource: string | HTMLImageElement | undefined
  readonly paintMask: string | HTMLImageElement | undefined
  readonly paintable: boolean
  readonly bounds: ReturnType<typeof vehicleBitmapBounds>
}

export type VehicleArtworkDescriptor = VehicleArtworkResources & (
  | { readonly kind: 'stock'; readonly skin: undefined; readonly normal: VehicleNormalDescriptor }
  | { readonly kind: 'bundled'; readonly skin: BundledVehicleSkinId; readonly normal: VehicleNormalDescriptor }
  | { readonly kind: 'studio'; readonly skin: StudioSkinId; readonly normal: undefined }
)

const artworkDescriptors = new Map<CarId, Map<VehicleSkinId | undefined, VehicleArtworkDescriptor>>()

/** Resolve the actual body once. Missing or mismatched Studio art uses stock geometry. */
export function vehicleArtworkDescriptor(car: CarId, skin?: VehicleSkinId): VehicleArtworkDescriptor {
  let descriptors = artworkDescriptors.get(car)
  const cached = descriptors?.get(skin)
  if (cached) return cached
  const descriptor = resolveVehicleArtworkDescriptor(car, skin)
  // Stock fallback is cached too. Registering a Studio revision invalidates its entry.
  if (descriptor.bitmap) {
    if (!descriptors) {
      descriptors = new Map()
      artworkDescriptors.set(car, descriptors)
    }
    descriptors.set(skin, descriptor)
  }
  return descriptor
}

function resolveVehicleArtworkDescriptor(car: CarId, skin?: VehicleSkinId): VehicleArtworkDescriptor {
  if (skin && isStudioSkinId(skin)) {
    const art = studioVehicleArt(car, skin)
    if (art) return {
      kind: 'studio', car, skin, factoryUrl: art.bitmap.src, bitmap: art.bitmap,
      pixels: [art.bitmap.naturalWidth, art.bitmap.naturalHeight],
      paintSource: art.source, paintMask: art.mask, paintable: Boolean(art.mask), normal: undefined, bounds: art.bounds,
    }
  } else if (skin && VEHICLE_SKIN_FEATURES[skin].definition.car === car) {
    const art = SEASONAL_VEHICLE_ART[skin]
    return {
      kind: 'bundled', car, skin, factoryUrl: art.url, bitmap: art.bitmap(), pixels: art.pixels,
      paintSource: art.keyUrl, paintMask: art.maskUrl, paintable: Boolean(art.maskUrl), normal: art.normal, bounds: art.bounds(),
    }
  }
  const art = STOCK_VEHICLE_ART[car]
  return {
    kind: 'stock', car, skin: undefined, factoryUrl: art.url, bitmap: getVehicleBitmap(car), pixels: art.pixels,
    paintSource: art.keyUrl, paintMask: art.maskUrl, paintable: Boolean(art.maskUrl), normal: art.normal, bounds: vehicleBitmapBounds(car),
  }
}

export function vehicleSkinUrl(car: CarId, skin?: VehicleSkinId): string {
  return vehicleArtworkDescriptor(car, skin).factoryUrl
}

export function vehicleSkinBounds(car: CarId, skin?: VehicleSkinId) {
  return vehicleArtworkDescriptor(car, skin).bounds
}

/** Missing Studio assets leave the stock body usable while the revision loads. */
export function getVehicleBodyBitmap(car: CarId, skin?: VehicleSkinId): HTMLImageElement | undefined {
  return vehicleArtworkDescriptor(car, skin).bitmap
}
