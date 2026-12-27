import type { BillingPanel } from '../components/billingOffers'
import type { CarId } from '@/domain/model'
import type { PaintColor } from '@/domain/progression/carPaint'
import type { QuestLedger } from '@/domain/progression/quests'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import type { ShopItemId } from '@/domain/progression/shopCatalog'
import type { ShopCommand, ShopReceipt } from '@/domain/progression/shopCommand'
import type { ShopConfig } from '@/domain/progression/shopOffers'
import type { ShopWallet } from '@/domain/progression/shopWallet'
import type { VehicleSkinId } from '@/domain/progression/vehicleSkins'

export interface ShopStorefrontModel {
  readonly car: CarId
  readonly ledger: QuestLedger
  readonly wallet: ShopWallet
  readonly config: ShopConfig
  readonly revision: number
  readonly item?: ShopItemId | undefined
  readonly color?: PaintColor | undefined
  readonly skinForCar?: ((car: CarId) => VehicleSkinId | undefined) | undefined
  readonly accountScope?: string | number | undefined
  readonly guest?: boolean | undefined
  readonly startInExchange?: boolean | undefined
  /** Transient reason for unavailable offers; render out of layout. */
  readonly loading?: string | undefined
  readonly unavailable?: string | undefined
  readonly trialUnavailable?: string | undefined
  readonly now?: number | undefined
}

export type ShopStorefrontRequest = {
  [Kind in ShopCommand['kind']]: Omit<Extract<ShopCommand, { kind: Kind }>, 'operationId'>
}[ShopCommand['kind']]

export type ShopStorefrontResult =
  | { readonly ok: true; readonly receipt: ShopReceipt; readonly model?: ShopStorefrontModel }
  | { readonly ok: false; readonly message: string; readonly model?: ShopStorefrontModel }

export interface ShopStorefrontActions {
  readonly billing?: BillingPanel | undefined
  close(): void
  openGarage(car: CarId): void
  submit(request: ShopStorefrontRequest, signal: AbortSignal): Promise<ShopStorefrontResult>
  testDrive?(appearance: ShopAppearance, signal: AbortSignal): void | Promise<void>
  purchaseConfirmed?(receipt: ShopReceipt, appearance: ShopAppearance): void
  secureAccount?(): void
  refreshOffers?(): void
  registerCleanup?(cleanup: () => void): void
}
