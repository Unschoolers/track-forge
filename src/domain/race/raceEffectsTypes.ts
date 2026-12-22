import type { Vector2 } from '@/domain/model'

export type RaceParticleKind =
  | 'dirt'
  | 'grass'
  | 'ice'
  | 'tire-smoke'
  | 'speed-line'
  | 'landing-dust'
  | 'jump-launch'
  | 'water'
  | 'water-ripple'
  | 'exhaust'
  | 'spark'

export interface RaceParticle extends Vector2 {
  readonly kind: RaceParticleKind
  /** Tire-smoke birth data, independent of the vehicle's current pose. */
  readonly vehicleId?: string
  readonly drift?: true
  /** Immutable birth layer; never follow the emitting vehicle onto another deck. */
  readonly raised?: true
  /** Stable identity across simulation snapshots for native visual emitters. */
  readonly emissionId?: number
  readonly vx: number
  readonly vy: number
  readonly life: number
  readonly maxLife: number
  readonly size: number
}

export interface SkidMark {
  readonly vehicleId?: string
  readonly street?: true
  readonly raised?: true
  readonly start: Vector2
  readonly end: Vector2
  readonly life: number
  readonly maxLife: number
  readonly width: number
}

export interface RaceEffectsState {
  readonly particles: readonly RaceParticle[]
  readonly skids: readonly SkidMark[]
  readonly previousTires: Readonly<Record<string, readonly [Vector2, Vector2]>>
  readonly nextEmissionId?: number
}

export interface RaceEffectEvent {
  readonly type: string
  readonly vehicleId?: string
  readonly strength?: number
  readonly jump?: true
  readonly reason?: string
  readonly x?: number
  readonly y?: number
}
