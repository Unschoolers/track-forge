import { MONSTER_TRUCK_SKIN_ID, VEHICLE_SKIN_FEATURES, VINTAGE_SKIN_ID, type VehiclePreviewSkinId } from '@/domain/progression/vehicleSkins'
import { CAR_IDS, type CarId } from '@/domain/model'
import blueUrl from '@/assets/vehicles/blue.webp?url&no-inline'
import redUrl from '@/assets/vehicles/red.webp?url&no-inline'
import greenUrl from '@/assets/vehicles/green.webp?url&no-inline'
import yellowUrl from '@/assets/vehicles/yellow.webp?url&no-inline'
import vintageUrl from '@/assets/vehicles/yellow-vintage.webp?url&no-inline'
import monsterTruckUrl from '@/assets/vehicles/green-monster-truck.webp?url&no-inline'
export const VINTAGE_BITMAP_URL = vintageUrl

/** Cropped transparent source pixels; the original world-space length is retained. */
const ART = {
  blue: { url: blueUrl, pixels: [768, 374], length: 42, centerX: 1 },
  red: { url: redUrl, pixels: [768, 324], length: 45, centerX: 0.5 },
  green: { url: greenUrl, pixels: [768, 448], length: 36, centerX: 0 },
  yellow: { url: yellowUrl, pixels: [768, 363], length: 49, centerX: -0.5 },
} as const satisfies Record<CarId, { url: string; pixels: readonly [number, number]; length: number; centerX: number }>

export function vehicleBitmapUrl(car: CarId, vintage = false): string {
  return car === 'yellow' && vintage ? vintageUrl : ART[car].url
}

export function vehicleBitmapBounds(car: CarId, vintage = false): { x: number; y: number; width: number; height: number } {
  const { pixels, length, centerX } = ART[car]
  const height = length * (car === 'yellow' && vintage ? 116 / 256 : pixels[1] / pixels[0])
  return { x: centerX - length / 2, y: -height / 2, width: length, height }
}

let artwork: ReadonlyMap<CarId, HTMLImageElement> | undefined
let loading: Promise<void> | undefined
const seasonalArtwork = new Map<VehiclePreviewSkinId, HTMLImageElement>()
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
  for (const id of Object.keys(SEASONAL_VEHICLE_ART) as VehiclePreviewSkinId[]) {
    const { url, pixels } = SEASONAL_VEHICLE_ART[id]
    seasonalArtwork.set(id, await decodeVehicleBitmap(url, pixels, id))
  }
}

/** Decode and validate once at startup, before either presentation can paint. */
export function loadVehicleBitmapArt(): Promise<void> {
  loading ??= Promise.all(CAR_IDS.map(async (car): Promise<readonly [CarId, HTMLImageElement]> =>
    [car, await decodeVehicleBitmap(ART[car].url, ART[car].pixels, car)],
  )).then(async images => { await loadSeasonalBitmaps(); artwork = new Map(images) })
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
  readonly id: VehiclePreviewSkinId
  readonly car: CarId
  readonly bitmap: HTMLImageElement
  readonly bounds: ReturnType<typeof vehicleBitmapBounds>
}

/** Skin artwork preserves the stock center and the source image's aspect ratio. */
function seasonalBounds(id: VehiclePreviewSkinId, pixels: readonly [number, number], visualScale: number): ReturnType<typeof vehicleBitmapBounds> {
  const stock = vehicleBitmapBounds(VEHICLE_SKIN_FEATURES[id].definition.car)
  const width = stock.width * visualScale
  const height = width * pixels[1] / pixels[0]
  return { x: stock.x + (stock.width - width) / 2, y: -height / 2, width, height }
}

function seasonalAdapter(id: VehiclePreviewSkinId, url: string, pixels: readonly [number, number], visualScale = 1) {
  return { url, pixels, bitmap: () => seasonalArtwork.get(id), bounds: () => seasonalBounds(id, pixels, visualScale) }
}

const MONSTER_TRUCK_VISUAL_SCALE = 1.4

/** One exhaustive artwork adapter map shared by real and preview rendering. */
export const SEASONAL_VEHICLE_ART = {
  [VINTAGE_SKIN_ID]: seasonalAdapter(VINTAGE_SKIN_ID, VINTAGE_BITMAP_URL, [256, 116]),
  [MONSTER_TRUCK_SKIN_ID]: seasonalAdapter(MONSTER_TRUCK_SKIN_ID, monsterTruckUrl, [768, 611], MONSTER_TRUCK_VISUAL_SCALE),
} satisfies Record<VehiclePreviewSkinId, ReturnType<typeof seasonalAdapter>>

export function seasonalVehicleBitmap(id: VehiclePreviewSkinId | undefined): SeasonalVehicleBitmap | undefined {
  if (id === undefined) return undefined
  const adapter = SEASONAL_VEHICLE_ART[id]
  const bitmap = adapter.bitmap()
  if (!bitmap) throw new Error(`Seasonal vehicle artwork is not loaded: ${id}`)
  return { id, car: VEHICLE_SKIN_FEATURES[id].definition.car, bitmap, bounds: adapter.bounds() }
}

/** Resolve the actual body before painting. Pre-boot UI can still use its image URL. */
export function getVehicleBodyBitmap(car: CarId, skin?: VehiclePreviewSkinId): HTMLImageElement | undefined {
  if (skin && VEHICLE_SKIN_FEATURES[skin].definition.car === car) return SEASONAL_VEHICLE_ART[skin].bitmap()
  return getVehicleBitmap(car)
}
