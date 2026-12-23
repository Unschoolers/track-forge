import type { CarId } from '@/domain/model'
import { isPaintColor, type PaintChoice, type PaintColor } from '@/domain/progression/carPaint'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { isShopFinish } from '@/domain/progression/shopCatalog'
import { matchesVehicleSkin, SLEIGH_SKIN_ID, type VehicleSkinId } from '@/domain/progression/vehicleSkins'

/** Additive extension to v9 paint, skin and underglow fields. */
export interface NearbyAppearance {
  readonly finish?: ShopAppearance['finish']
  readonly streaks?: PaintColor | undefined
  readonly smoke?: PaintColor | undefined
  readonly lightTrails?: PaintColor | undefined
}

export interface NearbyCosmetics {
  readonly paint: PaintChoice
  readonly skin?: VehicleSkinId
  readonly neonColor?: PaintColor
  readonly appearance?: NearbyAppearance
}

export function validNearbyAppearance(value: unknown): value is NearbyAppearance {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.entries(value).every(([key, entry]) => {
    if (key === 'finish') return entry === 'matte' || isShopFinish(entry)
    return (key === 'streaks' || key === 'smoke' || key === 'lightTrails') && isPaintColor(entry)
  })
}

export function nearbyShopAppearance(car: CarId, cosmetics: NearbyCosmetics): ShopAppearance | undefined {
  const { paint, skin, neonColor, appearance } = cosmetics
  if (!appearance) return undefined
  const fixed = skin === SLEIGH_SKIN_ID
  return {
    car, paint: fixed ? 'factory' : paint, ...(skin ? { skin } : {}),
    finish: fixed ? 'matte' : appearance.finish ?? 'matte',
    ...(neonColor ? { neon: neonColor } : {}),
    ...(appearance.streaks ? { streaks: appearance.streaks } : {}),
    ...(appearance.smoke ? { smoke: appearance.smoke } : {}),
    ...(appearance.lightTrails ? { lightTrails: appearance.lightTrails } : {}),
  }
}

function committedCosmetics(car: CarId, committed: ShopAppearance): NearbyCosmetics {
  const { paint, skin, neon, finish, streaks, smoke, lightTrails } = committed
  return { paint, ...(skin && matchesVehicleSkin(skin, car) ? { skin } : {}), ...(neon ? { neonColor: neon } : {}),
    appearance: { finish, ...(streaks ? { streaks } : {}), ...(smoke ? { smoke } : {}), ...(lightTrails ? { lightTrails } : {}) } }
}

/** Snapshot the confirmed choice at Ready, with legacy providers for older hosts and adapters. */
export class NearbyAppearanceSelection {
  paint: (car: CarId) => PaintChoice = () => 'factory'
  skin: (car: CarId) => VehicleSkinId | undefined = () => undefined
  neon: () => PaintColor | undefined = () => undefined
  committed: (car: CarId) => ShopAppearance | undefined = () => undefined
  private ready: { car: CarId; cosmetics: NearbyCosmetics } | undefined

  select(car: CarId, accepted: boolean): void {
    this.ready = accepted ? { car, cosmetics: this.forCar(car) } : undefined
  }

  reset(): void { this.ready = undefined }

  forCar(car: CarId): NearbyCosmetics {
    if (this.ready?.car === car) return this.ready.cosmetics
    const committed = this.committed(car)
    if (committed?.car === car) return committedCosmetics(car, committed)
    const skin = this.skin(car)
    const neonColor = this.neon()
    return { paint: this.paint(car), ...(skin && matchesVehicleSkin(skin, car) ? { skin } : {}), ...(neonColor ? { neonColor } : {}) }
  }
}
