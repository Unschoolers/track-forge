import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { SurfaceId } from '@/domain/model'

export type TireMaterial = 'snow' | 'grass' | 'sand' | 'dirt' | 'mud' | 'carpet' | 'rubber' | 'wet-rubber'
export interface TireTrailProfile {
  readonly rim: number
  readonly center: number
  readonly nightRim: number
  readonly rimAlpha: number
  readonly nightRimAlpha: number
  readonly strength: number
  readonly width: number
  readonly fadeInterval: number
  readonly expiry: number
}

// Values are presentation-only. Snow retains its existing appearance and timing.
export const TIRE_TRAIL_PROFILES: Readonly<Record<TireMaterial, TireTrailProfile>> = {
  snow: { rim: 0xfafdff, center: 0x577797, nightRim: 0xafc5db, rimAlpha: .28, nightRimAlpha: .13, strength: 1, width: 1, fadeInterval: 4, expiry: 48 },
  grass: { rim: 0x81943a, center: 0x354e13, nightRim: 0x455528, rimAlpha: .10, nightRimAlpha: .06, strength: .95, width: 1, fadeInterval: 3, expiry: 32 },
  sand: { rim: 0xf3d19a, center: 0x967044, nightRim: 0x927b55, rimAlpha: .22, nightRimAlpha: .12, strength: 1.15, width: 1.2, fadeInterval: 6, expiry: 60 },
  dirt: { rim: 0xb18b5e, center: 0x68472b, nightRim: 0x755b42, rimAlpha: .14, nightRimAlpha: .08, strength: 1.1, width: 1.1, fadeInterval: 5, expiry: 48 },
  mud: { rim: 0x826348, center: 0x38291e, nightRim: 0x594635, rimAlpha: .17, nightRimAlpha: .09, strength: 1.35, width: 1.2, fadeInterval: 6, expiry: 60 },
  carpet: { rim: 0x6e96d8, center: 0x183c84, nightRim: 0x425b8b, rimAlpha: .12, nightRimAlpha: .07, strength: .95, width: .95, fadeInterval: 2, expiry: 24 },
  rubber: { rim: 0x2d2c2a, center: 0x19191a, nightRim: 0x222326, rimAlpha: .04, nightRimAlpha: .025, strength: .65, width: .9, fadeInterval: 2, expiry: 22 },
  'wet-rubber': { rim: 0x343b40, center: 0x252c30, nightRim: 0x232b33, rimAlpha: .035, nightRimAlpha: .02, strength: .5, width: .9, fadeInterval: 1, expiry: 12 },
}

const GROUND: Record<TrackEnvironmentId, TireMaterial | undefined> = {
  grass: 'grass', desert: 'sand', 'kids-room': 'carpet', cityscape: undefined,
}

export function tireMaterial(environment: TrackEnvironmentId, surface: SurfaceId | 'grass', wet: boolean, sliding: boolean): TireMaterial | undefined {
  if (surface === 'grass') {
    const ground = GROUND[environment]
    return ground === 'grass' && wet ? 'mud' : ground ?? (sliding ? (wet ? 'wet-rubber' : 'rubber') : undefined)
  }
  if (surface === 'dirt') {
    if (environment === 'desert') return 'sand'
    if (environment === 'kids-room') return 'dirt'
    return wet ? 'mud' : 'dirt'
  }
  return sliding ? (wet ? 'wet-rubber' : 'rubber') : undefined
}
