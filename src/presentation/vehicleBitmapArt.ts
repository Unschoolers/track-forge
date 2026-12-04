import { VEHICLE_SKINS, VINTAGE_SKIN_ID, type VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { CAR_IDS, type CarId } from '@/domain/model'
import blueUrl from '@/assets/vehicles/blue.webp?url&no-inline'
import redUrl from '@/assets/vehicles/red.webp?url&no-inline'
import greenUrl from '@/assets/vehicles/green.webp?url&no-inline'
import yellowUrl from '@/assets/vehicles/yellow.webp?url&no-inline'
import vintageUrl from '@/assets/vehicles/yellow-vintage.webp?url&no-inline'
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
let vintageBitmap: HTMLImageElement | undefined
export function getVintageBitmap(): HTMLImageElement | undefined { return vintageBitmap }
function loadVintageBitmap(): Promise<void> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      if (image.naturalWidth !== 256 || image.naturalHeight !== 116) { reject(new Error('Unexpected Vintage vehicle artwork dimensions')); return }
      vintageBitmap = image
      resolve()
    }
    image.onerror = () => reject(new Error('Could not load Vintage vehicle artwork'))
    image.src = vintageUrl
  })
}

/** Decode and validate once at startup, before either presentation can paint. */
export function loadVehicleBitmapArt(): Promise<void> {
  loading ??= Promise.all(CAR_IDS.map(car => new Promise<readonly [CarId, HTMLImageElement]>((resolve, reject) => {
    const image = new Image()
    const [width, height] = ART[car].pixels
    image.onload = () => {
      if (image.naturalWidth !== width || image.naturalHeight !== height) {
        reject(new Error(`Unexpected vehicle artwork dimensions for ${car}`))
        return
      }
      resolve([car, image])
    }
    image.onerror = () => reject(new Error(`Could not load vehicle artwork for ${car}`))
    image.src = vehicleBitmapUrl(car)
  }))).then(async images => { await loadVintageBitmap(); artwork = new Map(images) })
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

/** One exhaustive artwork adapter map shared by real and preview rendering. */
export const SEASONAL_VEHICLE_ART = {
  [VINTAGE_SKIN_ID]: { url: VINTAGE_BITMAP_URL, bitmap: getVintageBitmap, bounds: () => vehicleBitmapBounds('yellow', true) },
} satisfies Record<VehicleSkinId, {
  readonly url: string
  readonly bitmap: () => HTMLImageElement | undefined
  readonly bounds: () => ReturnType<typeof vehicleBitmapBounds>
}>

export function seasonalVehicleBitmap(id: VehicleSkinId | undefined): SeasonalVehicleBitmap | undefined {
  if (id === undefined) return undefined
  const adapter = SEASONAL_VEHICLE_ART[id]
  const bitmap = adapter.bitmap()
  if (!bitmap) throw new Error('Seasonal vehicle artwork is not loaded: ' + id)
  return { id, car: VEHICLE_SKINS[id].car, bitmap, bounds: adapter.bounds() }
}
