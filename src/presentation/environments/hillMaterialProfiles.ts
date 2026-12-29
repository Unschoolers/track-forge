import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { colorFromHex } from './bitmapTerrainPalette'
import type { ElevationFinish, ElevationMaterial, ElevationShading, ElevationStrata } from './elevationMaterials'
import { TERRAIN_MATERIAL_REFERENCES, type KidsRoomHillSwatch, type OutdoorHillSwatch } from './terrainMaterialReferences'

type ExistingHillEnvironment = Exclude<TrackEnvironmentId, 'kids-room'>

export type KidsRoomHillSwatches<T> = Readonly<Record<KidsRoomHillSwatch, T>>

interface HillMaterialProfile extends Pick<ElevationMaterial<OutdoorHillSwatch>, 'plateau' | 'slope'> {
  readonly glaze?: readonly [day: string, night: string]
  readonly strata?: ElevationStrata
  readonly relief?: 'natural'
  readonly clearWeather?: { readonly day: ElevationFinish; readonly night: ElevationFinish }
}

const MEADOW_PASTURE = {
  day: {
    shading: {
      plateauGlaze: 'rgba(160,182,90,0.14)',
      slopeShadow: '24,36,23', slopeShadowStrength: 0.15,
      slopeLight: '244,214,151', slopeLightStrength: 0.105,
    },
    slopeTint: 'rgba(130,103,49,0.36)',
  },
  night: {
    shading: {
      plateauGlaze: 'rgba(114,155,127,0.13)',
      slopeShadow: '9,29,30', slopeShadowStrength: 0.155,
      slopeLight: '152,197,170', slopeLightStrength: 0.11,
    },
    slopeTint: 'rgba(83,91,52,0.32)',
  },
} satisfies NonNullable<HillMaterialProfile['clearWeather']>

const MEADOW_SLATE_BANDS = { bands: Object.values({ foot: 6, ledge: 15, rim: 21 }), halfWidth: 2.4 }
const MEADOW_SUMMIT = {
  day: {
    shading: {
      plateauGlaze: 'rgba(219,225,173,0.35)',
      slopeShadow: '21,36,45', slopeShadowStrength: 0.17,
      slopeLight: '230,233,202', slopeLightStrength: 0.145,
    },
    slopeTint: 'rgba(104,127,135,0.76)',
    strata: { ...MEADOW_SLATE_BANDS, color: colorFromHex('#2a3740'), strength: 0.41 },
  },
  night: {
    shading: {
      plateauGlaze: 'rgba(159,192,191,0.27)',
      slopeShadow: '8,19,41', slopeShadowStrength: 0.175,
      slopeLight: '181,212,239', slopeLightStrength: 0.17,
    },
    slopeTint: 'rgba(81,108,139,0.76)',
    strata: { ...MEADOW_SLATE_BANDS, color: colorFromHex('#121f33'), strength: 0.42 },
  },
} satisfies NonNullable<HillMaterialProfile['clearWeather']>

const HILL_MATERIALS: Readonly<Record<ExistingHillEnvironment, readonly [HillMaterialProfile, HillMaterialProfile]>> = {
  grass: [
    { ...TERRAIN_MATERIAL_REFERENCES.grass.level1, relief: 'natural', clearWeather: MEADOW_PASTURE },
    { ...TERRAIN_MATERIAL_REFERENCES.grass.level2, relief: 'natural', clearWeather: MEADOW_SUMMIT,
      glaze: ['rgba(194,198,154,0.08)', 'rgba(146,170,148,0.17)'],
      strata: { color: colorFromHex('#374226'), strength: 0.26, bands: Object.values({ lower: 7, upper: 15 }), halfWidth: 3 } },
  ],
  desert: [
    { ...TERRAIN_MATERIAL_REFERENCES.desert.level1, relief: 'natural' },
    { ...TERRAIN_MATERIAL_REFERENCES.desert.level2, relief: 'natural', glaze: ['rgba(255,220,182,0.07)', 'rgba(211,175,135,0.14)'],
      strata: { color: colorFromHex('#803923'), strength: 0.47, bands: Object.values({ lower: 5, middle: 12, upper: 19 }), halfWidth: 2.6 } },
  ],
  cityscape: [
    TERRAIN_MATERIAL_REFERENCES.cityscape.level1,
    { ...TERRAIN_MATERIAL_REFERENCES.cityscape.level2, glaze: ['rgba(206,215,214,0.10)', 'rgba(164,177,195,0.19)'],
      strata: { color: colorFromHex('#27333a'), strength: 0.48, bands: Object.values({ lower: 7, upper: 16 }), halfWidth: 2.8 } },
  ],
}

const PAGE_STRATA: ElevationStrata = { color: colorFromHex('#917560'), strength: 0.51,
  bands: Object.values({ first: 4, second: 9, third: 14, fourth: 19 }), halfWidth: 1.8 }
const WALNUT_STRATA: ElevationStrata = { color: colorFromHex('#37221b'), strength: 0.65,
  bands: Object.values({ lower: 6, upper: 16 }), halfWidth: 3 }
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
  const lighting = night ? 'night' : 'day'
  const build = (profile: HillMaterialProfile): ElevationMaterial<T> => ({
    plateau: swatches[profile.plateau],
    slope: swatches[profile.slope],
    shading: profile.glaze ? { ...shading, plateauGlaze: profile.glaze[night ? 1 : 0] } : shading,
    ...(profile.strata ? { strata: profile.strata } : {}),
    ...(profile.relief ? { relief: profile.relief } : {}),
    ...(profile.clearWeather ? { clearWeather: profile.clearWeather[lighting] } : {}),
  })
  return [build(lower), build(upper)]
}
