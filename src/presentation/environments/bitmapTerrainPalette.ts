import type { ElevationShading } from './elevationMaterials'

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

const MEADOW_SHORE = { variation: 0.46, bankTexture: 0.52, bankOpacity: 0.88, shallowOpacity: 0.68, contact: 0.56, glintLength: 11 }
const DESERT_SHORE = { variation: 0.33, bankTexture: 0.36, bankOpacity: 0.92, shallowOpacity: 0.62, contact: 0.64, glintLength: 15 }
const CITY_SHORE = { variation: 0.17, bankTexture: 0.53, bankOpacity: 0.95, shallowOpacity: 0.56, contact: 0.88, glintLength: 23 }
const KIDS_ROOM_SHORE = { variation: 0.15, bankTexture: 0.12, bankOpacity: 0.96, shallowOpacity: 0.76, contact: 0.86, glintLength: 13 }

interface BitmapTerrainProfile extends BitmapTerrainPalette {
  readonly raised: ElevationShading
}

type LightingProfiles = Readonly<Record<'day' | 'night', BitmapTerrainProfile>>

export const MEADOW_TERRAIN_ART = {
  day: {
    outerBank: '#8b8553', wetBank: '#4e4833', deepGlaze: 'rgba(2,47,72,0.22)',
    shallow: ['#308e87', '#73b69b', '#bdd49f'], contact: '#e1edc1',
    shore: MEADOW_SHORE, shallowScale: 0.79, glintOpacity: 0.23,
    raised: {
      slopeShadow: '10,26,20', slopeLight: '246,224,173',
      slopeShadowStrength: 0.135, slopeLightStrength: 0.095,
      plateauGlaze: 'rgba(210,228,137,0.13)',
    },
  },
  night: {
    outerBank: '#4f5340', wetBank: '#31392e', deepGlaze: 'rgba(5,20,38,0.77)',
    shallow: ['#27616a', '#438c83', '#83a996'], contact: '#a2bfab',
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
    outerBank: '#e6c287', wetBank: '#a57a4d', deepGlaze: 'rgba(0,74,100,0.14)',
    shallow: ['#169c9c', '#58d4c2', '#c4e7b5'], contact: '#fff2d6',
    shore: DESERT_SHORE, shallowScale: 0.72, glintOpacity: 0.32,
    raised: {
      slopeShadow: '117,65,34', slopeLight: '255,229,170',
      slopeShadowStrength: 0.08, slopeLightStrength: 0.085,
      plateauGlaze: 'rgba(255,230,175,0.17)',
    },
  },
  night: {
    outerBank: '#9c8064', wetBank: '#62514b', deepGlaze: 'rgba(4,19,39,0.74)',
    shallow: ['#28687c', '#408f97', '#78b0a5'], contact: '#c9d4b9',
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
    shore: CITY_SHORE, glintOpacity: 0.27, bankScale: 0.66, shallowScale: 0.68,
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
    shore: CITY_SHORE, glintOpacity: 0.14, bankScale: 0.66, shallowScale: 0.68,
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
    bankScale: 0.55, shallowScale: 0.42,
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
    bankScale: 0.55, shallowScale: 0.42,
  },
} as const satisfies LightingProfiles
