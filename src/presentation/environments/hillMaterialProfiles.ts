import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { ElevationMaterial, ElevationShading, ElevationStrata } from './elevationMaterials'

type HillSwatch = 'ground' | 'face' | 'summit'

interface HillMaterialProfile {
  readonly plateau: HillSwatch
  readonly slope: HillSwatch
  readonly glaze?: readonly [day: string, night: string]
  readonly strata?: ElevationStrata
  readonly relief?: 'natural'
}

const HILL_MATERIALS: Readonly<Record<TrackEnvironmentId, readonly [HillMaterialProfile, HillMaterialProfile]>> = {
  grass: [
    { plateau: 'ground', slope: 'face', relief: 'natural' },
    { plateau: 'summit', slope: 'face', relief: 'natural', glaze: ['rgba(194,198,154,0.08)', 'rgba(146,170,148,0.17)'],
      strata: { color: [55, 66, 38], strength: 0.26, bands: [7, 15], halfWidth: 3 } },
  ],
  desert: [
    { plateau: 'ground', slope: 'face', relief: 'natural' },
    { plateau: 'summit', slope: 'face', relief: 'natural', glaze: ['rgba(255,220,182,0.07)', 'rgba(211,175,135,0.14)'],
      strata: { color: [128, 57, 35], strength: 0.47, bands: [5, 12, 19], halfWidth: 2.6 } },
  ],
  cityscape: [
    { plateau: 'ground', slope: 'face' },
    { plateau: 'summit', slope: 'face', glaze: ['rgba(206,215,214,0.10)', 'rgba(164,177,195,0.19)'],
      strata: { color: [39, 51, 58], strength: 0.48, bands: [7, 16], halfWidth: 2.8 } },
  ],
  'kids-room': [
    { plateau: 'face', slope: 'face',
      strata: { color: [82, 38, 112], strength: 0.51, bands: [6], halfWidth: 4 } },
    { plateau: 'summit', slope: 'face', glaze: ['rgba(255,243,211,0.07)', 'rgba(202,182,142,0.13)'],
      strata: { color: [17, 154, 175], strength: 0.88, bands: [6, 16], halfWidth: 4 } },
  ],
}

export function hillMaterialsForEnvironment<T>(
  environment: TrackEnvironmentId,
  swatches: Readonly<Record<HillSwatch, T>>,
  shading: ElevationShading,
  night: boolean,
): readonly [ElevationMaterial<T>, ElevationMaterial<T>] {
  const [lower, upper] = HILL_MATERIALS[environment]
  const build = (profile: HillMaterialProfile): ElevationMaterial<T> => ({
    plateau: swatches[profile.plateau],
    slope: swatches[profile.slope],
    shading: profile.glaze ? { ...shading, plateauGlaze: profile.glaze[night ? 1 : 0] } : shading,
    ...(profile.strata ? { strata: profile.strata } : {}),
    ...(profile.relief ? { relief: profile.relief } : {}),
  })
  return [build(lower), build(upper)]
}
