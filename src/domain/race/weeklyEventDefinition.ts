import type { CarId } from '../carId.js'
import type { VehicleSkinId } from '../progression/vehicleSkinId.js'

export interface CupReward {
  readonly skinId: VehicleSkinId
  readonly topRank: number
}
type ThreeTracks = readonly [string, string, string]
export type WeeklyEventDefinition = {
  readonly date: string
  readonly id: string
  readonly title: string
  readonly trackIds: ThreeTracks
  readonly extraReward?: CupReward
} & ({ readonly kind: 'special'; readonly car: CarId } | { readonly kind: 'standard'; readonly car?: CarId })
