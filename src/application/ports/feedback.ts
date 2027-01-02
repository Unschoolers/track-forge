import type { CarId, SurfaceId } from '@/domain/model'
import type { DriftBoostSnapshot } from '@/domain/race/driftBoost'
import type { CountdownCue } from '@/domain/race/raceState'

export const FEEDBACK_EVENT_TYPES = [
  'horn',
  'ui',
  'countdown',
  'engine',
  'surface',
  'tire-slip',
  'curb',
  'cone-hit',
  'landing',
  'rival',
  'position-change',
  'finish',
  'boost-ignition',
  'drift-qualified',
  'drift-multiplier',
  'drift-chain-warning',
  'jump-takeoff',
] as const

export type UiSound =
  | 'switch' | 'open' | 'back' | 'paint' | 'garage-lock' | 'card-turn' | 'legendary-foil'
  | 'paint-pop' | 'paint-jackpot' | 'paint-batch'
  | 'reward-charge' | 'reward-flip' | 'reward-avatar' | 'shop-unlock'

/** Unit direction in camera space, with positive components pointing right and forward. */
export type HornDirection = { readonly right: number; readonly forward: number }

export type FeedbackEvent =
  | { readonly type: 'horn'; readonly volume: number; readonly direction?: HornDirection }
  | { readonly type: 'countdown'; readonly cue: CountdownCue }
  | { readonly type: 'ui'; readonly emphasis: 'normal' | 'confirm' | 'danger'; readonly sound?: UiSound; readonly signal?: AbortSignal }
  | {
      readonly type: 'engine'
      readonly car: CarId
      readonly speedRatio: number
      readonly throttle: number
      readonly cornering: number
      readonly boost?: DriftBoostSnapshot | undefined
    }
  | {
      readonly type: 'surface'
      readonly surface: SurfaceId | 'grass'
      readonly speedRatio: number
      readonly grounded?: boolean
    }
  | {
      readonly type: 'tire-slip'
      readonly strength: number
      readonly speedRatio?: number
      readonly surface?: SurfaceId | 'grass'
      /** Optional 0–1 intensity for the grip-loss haptic. */
      readonly gripLoss?: number
    }
  | { readonly type: 'landing'; readonly strength: number; readonly jump?: true }
  | { readonly type: 'rival'; readonly car: CarId | undefined; readonly proximity: number; readonly pan: number; readonly speedRatio: number }
  | { readonly type: 'curb'; readonly speed: number }
  | { readonly type: 'cone-hit'; readonly strength: number }
  | { readonly type: 'boost-ignition' }
  | { readonly type: 'drift-qualified' }
  | { readonly type: 'drift-multiplier' }
  | { readonly type: 'drift-chain-warning' }
  | { readonly type: 'jump-takeoff'; readonly strength: number }
  | { readonly type: 'position-change'; readonly direction: 'gain' | 'loss'; readonly place: number }
  | {
      readonly type: 'finish'
      readonly place: number
      readonly newRecord: boolean
    }

export interface FeedbackPort {
  unlock(): void
  setEnabled(enabled: boolean): void
  handle(event: FeedbackEvent): void
  silenceContinuous(): void
  destroy(): void
}
