import type { CarId } from '../carId.js'
import type { PaintColor } from './paintColors.js'

export interface LiveChallenge {
  readonly objective: 'finish' | 'win'
  readonly car: CarId | null
  readonly target: number
  readonly durationHours: number
  readonly rewardColor: PaintColor
  readonly rewardCount: number
}
