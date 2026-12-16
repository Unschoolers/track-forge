import type { CupRoundSettings } from './cupRoundSettings.js'
import type { CarId } from '../carId.js'
import type { VehicleSkinId } from '../progression/vehicleSkinId.js'

export interface CupReward {
  readonly skinId: VehicleSkinId
  readonly topRank: number
}
export type WeeklyEventDefinition = {
  readonly date: string
  readonly id: string
  readonly title: string
  readonly trackIds: readonly string[]
  readonly roundSettings?: readonly CupRoundSettings[]
  readonly extraReward?: CupReward
} & ({ readonly kind: 'special'; readonly car: CarId } | { readonly kind: 'standard'; readonly car?: CarId })
