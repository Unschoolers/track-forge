import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { ElevationMaterial, ElevationShading, ElevationStrata } from './elevationMaterials'
import { TERRAIN_MATERIAL_REFERENCES, type KidsRoomHillSwatch, type OutdoorHillSwatch } from './terrainMaterialReferences'

type ExistingHillEnvironment = Exclude<TrackEnvironmentId, 'kids-room'>

export type KidsRoomHillSwatches<T> = Readonly<Record<KidsRoomHillSwatch, T>>

interface HillMaterialProfile extends Pick<ElevationMaterial<OutdoorHillSwatch>, 'plateau' | 'slope'> {
  readonly glaze?: readonly [day: string, night: string]
  readonly strata?: ElevationStrata
  readonly relief?: 'natural'
}

const HILL_MATERIALS: Readonly<Record<ExistingHillEnvironment, readonly [HillMaterialProfile, HillMaterialProfile]>> = {
  grass: [
    { ...TERRAIN_MATERIAL_REFERENCES.grass.level1, relief: 'natural' },
    { ...TERRAIN_MATERIAL_REFERENCES.grass.level2, relief: 'natural', glaze: ['rgba(194,198,154,0.08)', 'rgba(146,170,148,0.17)'],
      strata: { color: [55, 66, 38], strength: 0.26, bands: [7, 15], halfWidth: 3 } },
  ],
  desert: [
    { ...TERRAIN_MATERIAL_REFERENCES.desert.level1, relief: 'natural' },
    { ...TERRAIN_MATERIAL_REFERENCES.desert.level2, relief: 'natural', glaze: ['rgba(255,220,182,0.07)', 'rgba(211,175,135,0.14)'],
      strata: { color: [128, 57, 35], strength: 0.47, bands: [5, 12, 19], halfWidth: 2.6 } },
  ],
  cityscape: [
    TERRAIN_MATERIAL_REFERENCES.cityscape.level1,
    { ...TERRAIN_MATERIAL_REFERENCES.cityscape.level2, glaze: ['rgba(206,215,214,0.10)', 'rgba(164,177,195,0.19)'],
      strata: { color: [39, 51, 58], strength: 0.48, bands: [7, 16], halfWidth: 2.8 } },
  ],
}

const PAGE_STRATA: ElevationStrata = { color: [145, 117, 96], strength: 0.51, bands: [4, 9, 14, 19], halfWidth: 1.8 }
const WALNUT_STRATA: ElevationStrata = { color: [55, 34, 27], strength: 0.65, bands: [6, 16], halfWidth: 3 }
const WALNUT_GLAZE = { day: 'rgba(255,243,211,0.07)', night: 'rgba(202,182,142,0.13)' }

export function kidsRoomHillMaterials<T>(
  swatches: KidsRoomHillSwatches<T>, shading: ElevationShading, night: boolean,
): readonly [ElevationMaterial<T>, ElevationMaterial<T>] {
  const { level1, level2 } = TERRAIN_MATERIAL_REFERENCES['kids-room']
  return [
    { plateau: swatches[level1.plateau], slope: swatches[level1.slope], shading, strata: PAGE_STRATA },
    { plateau: swatches[level2.plateau], slope: swatches[level2.slope], strata: WALNUT_STRATA,
      shading: { ...shading, plateauGlaze: WALNUT_GLAZE[night ? 'night' : 'day'] } },
  ]
}

export function hillMaterialsForEnvironment<T>(
  environment: ExistingHillEnvironment,
  swatches: Readonly<Record<OutdoorHillSwatch, T>>,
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
