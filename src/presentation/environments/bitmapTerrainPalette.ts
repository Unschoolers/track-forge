import type { ElevationShading } from './elevationMaterials'
import type { ShorelineDetailColors } from './shorelineDetails'

/** Visual-only terrain tint profile. All color choices are independent of
 * terrain kind, friction, height and collision. New themes supply data here
 * rather than branching in the tile painter. */
export interface BitmapTerrainPalette {
  readonly outerBank: string
  readonly wetBank: string
  readonly deepGlaze: string
  readonly shallow: readonly [string, string, string]
  readonly contact: string
  readonly waterEdge?: string
  readonly shore: WaterShoreStyle
  readonly glintOpacity: number
  readonly shoreDetails?: ShorelineDetailColors
  readonly waterDetail?: 'oil-slicks'
  /** Width multipliers, in (0, 1]; smaller spills need narrower rims. */
  readonly bankScale?: number
  readonly shallowScale?: number
}

interface WaterShoreStyle {
  readonly variation: number
  readonly bankTexture: number
  readonly bankOpacity: number
  readonly shallowOpacity: number
  readonly contact: number
  readonly glintLength: number
}

const MEADOW_SHORE = { variation: 0.76, bankTexture: 0.26, bankOpacity: 0.93, shallowOpacity: 0.31, contact: 0.92, glintLength: 11 }
const DESERT_SHORE = { variation: 0.67, bankTexture: 0.32, bankOpacity: 0.86, shallowOpacity: 0.38, contact: 0.83, glintLength: 15 }
const CITY_SHORE = { variation: 0.07, bankTexture: 0.49, bankOpacity: 0.86, shallowOpacity: 0.39, contact: 0.88, glintLength: 23 }
const KIDS_ROOM_SHORE = { variation: 0.04, bankTexture: 0.12, bankOpacity: 0.93, shallowOpacity: 0.57, contact: 0.86, glintLength: 13 }

interface BitmapTerrainProfile extends BitmapTerrainPalette {
  readonly raised: ElevationShading
}

type LightingProfiles = Readonly<Record<'day' | 'night', BitmapTerrainProfile>>

export const MEADOW_TERRAIN_ART = {
  day: {
    outerBank: '#796d44', wetBank: '#403c29', deepGlaze: 'rgba(2,47,72,0.22)',
    shallow: ['#378c81', '#58a089', '#86aa79'], contact: '#e1edc1', waterEdge: '#423e2d',
    shoreDetails: { stone: ['#514b3688', '#83785f', '#a89c7f'], reeds: ['#344d30', '#82934a'] },
    shore: MEADOW_SHORE, shallowScale: 0.79, glintOpacity: 0.23,
    raised: {
      slopeShadow: '10,26,20', slopeLight: '246,224,173',
      slopeShadowStrength: 0.135, slopeLightStrength: 0.095,
      plateauGlaze: 'rgba(210,228,137,0.13)',
    },
  },
  night: {
    outerBank: '#4f5340', wetBank: '#31392e', deepGlaze: 'rgba(5,20,38,0.77)',
    shallow: ['#27616a', '#397a71', '#627d63'], contact: '#a2bfab', waterEdge: '#253f38',
    shoreDetails: { stone: ['#252e2888', '#5a5b49', '#767763'], reeds: ['#243930', '#526b44'] },
    shore: MEADOW_SHORE, shallowScale: 0.79, glintOpacity: 0.12,
    raised: {
      slopeShadow: '10,26,20', slopeLight: '246,224,173',
      slopeShadowStrength: 0.135, slopeLightStrength: 0.095,
      plateauGlaze: 'rgba(126,152,126,0.10)',
    },
  },
} as const satisfies LightingProfiles

export const DESERT_TERRAIN_ART = {
  day: {
    outerBank: '#e7c08a', wetBank: '#a27449', deepGlaze: 'rgba(0,74,100,0.14)',
    shallow: ['#169c9c', '#49b8aa', '#97c79e'], contact: '#fff2d6', waterEdge: '#ad8754',
    shoreDetails: { stone: ['#82552e76', '#b48b62', '#d9b98a'] },
    shore: DESERT_SHORE, shallowScale: 0.72, glintOpacity: 0.32,
    raised: {
      slopeShadow: '117,65,34', slopeLight: '255,229,170',
      slopeShadowStrength: 0.08, slopeLightStrength: 0.085,
      plateauGlaze: 'rgba(255,230,175,0.17)',
    },
  },
  night: {
    outerBank: '#9c8064', wetBank: '#62514b', deepGlaze: 'rgba(4,19,39,0.74)',
    shallow: ['#28687c', '#38828b', '#6b998c'], contact: '#c9d4b9', waterEdge: '#394e43',
    shoreDetails: { stone: ['#41352c88', '#76614b', '#a18870'] },
    shore: DESERT_SHORE, shallowScale: 0.72, glintOpacity: 0.14,
    raised: {
      slopeShadow: '24,21,32', slopeLight: '172,155,134',
      slopeShadowStrength: 0.08, slopeLightStrength: 0.055,
      plateauGlaze: 'rgba(185,161,138,0.07)',
    },
  },
} as const satisfies LightingProfiles


export const CITY_TERRAIN_ART = {
  day: {
    outerBank: '#adb2a9', wetBank: '#293b42', deepGlaze: 'rgba(7,27,45,0.17)',
    shallow: ['#366777', '#53858c', '#648c88'], contact: '#c4d1cc', waterEdge: '#0e2430',
    shore: CITY_SHORE, glintOpacity: 0.27, bankScale: 0.52, shallowScale: 0.46,
    raised: {
      slopeShadow: '27,36,42', slopeLight: '224,220,196',
      slopeShadowStrength: 0.10, slopeLightStrength: 0.06,
      plateauGlaze: 'rgba(231,238,232,0.23)',
    },
    waterDetail: 'oil-slicks',
  },
  night: {
    outerBank: '#5c686d', wetBank: '#1c2734', deepGlaze: 'rgba(3,15,30,0.72)',
    shallow: ['#255363', '#376977', '#527d85'], contact: '#96afb0', waterEdge: '#0d1d2b',
    shore: CITY_SHORE, glintOpacity: 0.14, bankScale: 0.52, shallowScale: 0.46,
    raised: {
      slopeShadow: '9,16,27', slopeLight: '156,180,185',
      slopeShadowStrength: 0.085, slopeLightStrength: 0.055,
      plateauGlaze: 'rgba(160,175,182,0.12)',
    },
    waterDetail: 'oil-slicks',
  },
} as const satisfies LightingProfiles


export const KIDS_ROOM_TERRAIN_ART = {
  day: {
    outerBank: '#367abd', wetBank: '#123e79', deepGlaze: 'rgba(7,54,105,0.13)',
    shallow: ['#2e9dc8', '#63cbe9', '#a6e5fa'], contact: '#d6f6ff',
    shore: KIDS_ROOM_SHORE, glintOpacity: 0.36,
    raised: {
      slopeShadow: '67,25,48', slopeLight: '255,232,210',
      slopeShadowStrength: 0.115, slopeLightStrength: 0.075,
      plateauGlaze: 'rgba(255,230,237,0.13)',
    },
    bankScale: 0.46, shallowScale: 0.36,
  },
  night: {
    outerBank: '#315b88', wetBank: '#162c52', deepGlaze: 'rgba(5,22,52,0.68)',
    shallow: ['#28658d', '#4789af', '#82bdd6'], contact: '#b8ddea',
    shore: KIDS_ROOM_SHORE, glintOpacity: 0.19,
    raised: {
      slopeShadow: '24,14,35', slopeLight: '184,156,176',
      slopeShadowStrength: 0.10, slopeLightStrength: 0.055,
      plateauGlaze: 'rgba(180,152,179,0.12)',
    },
    bankScale: 0.46, shallowScale: 0.36,
  },
} as const satisfies LightingProfiles
