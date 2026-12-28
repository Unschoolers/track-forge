import type { ElevationShading } from './elevationMaterials'

export interface ShorelineDetailColors {
  readonly stone: readonly [shadow: string, face: string, light: string]
  readonly reeds?: readonly [dark: string, light: string]
  readonly frost?: boolean
}

const RGB = { radix: 16, redShift: 16, greenShift: 8, mask: 255 }

export function colorFromHex(hex: string): readonly [number, number, number] {
  const color = Number.parseInt(hex.slice(1), RGB.radix)
  return [(color >> RGB.redShift) & RGB.mask, (color >> RGB.greenShift) & RGB.mask, color & RGB.mask]
}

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
  readonly crossSwellOpacity?: number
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

const MEADOW_SHORE = { variation: 0.76, bankTexture: 0.26, bankOpacity: 0.93, shallowOpacity: 0.56, contact: 0.63, glintLength: 11 }
const DESERT_SHORE = { variation: 0.67, bankTexture: 0.32, bankOpacity: 0.86, shallowOpacity: 0.61, contact: 0.59, glintLength: 15 }
const CITY_SHORE = { variation: 0.07, bankTexture: 0.49, bankOpacity: 0.86, shallowOpacity: 0.62, contact: 0.88, glintLength: 16 }
const KIDS_ROOM_SHORE = { variation: 0.04, bankTexture: 0.12, bankOpacity: 0.93, shallowOpacity: 0.57, contact: 0.86, glintLength: 13 }

interface BitmapTerrainProfile extends BitmapTerrainPalette {
  readonly raised: ElevationShading
}

type LightingProfiles = Readonly<Record<'day' | 'night', BitmapTerrainProfile>>

export const MEADOW_TERRAIN_ART = {
  day: {
    outerBank: '#796d44', wetBank: '#403c29', deepGlaze: 'rgba(11,44,56,0.42)',
    shallow: ['#2f756e', '#528d74', '#969b68'], contact: '#c9e0cb', waterEdge: '#423e2d',
    shoreDetails: { stone: ['#514b3688', '#83785f', '#a89c7f'], reeds: ['#344d30', '#82934a'] },
    shore: MEADOW_SHORE, shallowScale: 0.98, glintOpacity: 0.18,
    raised: {
      slopeShadow: '10,26,20', slopeLight: '246,224,173',
      slopeShadowStrength: 0.135, slopeLightStrength: 0.095,
      plateauGlaze: 'rgba(178,188,143,0.06)',
    },
  },
  night: {
    outerBank: '#4f5340', wetBank: '#31392e', deepGlaze: 'rgba(5,20,38,0.77)',
    shallow: ['#245460', '#39685f', '#66745b'], contact: '#a2bfab', waterEdge: '#253f38',
    shoreDetails: { stone: ['#252e2888', '#5a5b49', '#767763'], reeds: ['#243930', '#526b44'] },
    shore: MEADOW_SHORE, shallowScale: 0.98, glintOpacity: 0.12,
    raised: {
      slopeShadow: '10,24,30', slopeLight: '161,214,201',
      slopeShadowStrength: 0.14, slopeLightStrength: 0.105,
      plateauGlaze: 'rgba(136,185,167,0.13)',
    },
  },
} as const satisfies LightingProfiles

export const DESERT_TERRAIN_ART = {
  day: {
    outerBank: '#e7c08a', wetBank: '#a27449', deepGlaze: 'rgba(5,64,79,0.39)',
    shallow: ['#208b88', '#68a68e', '#c3b583'], contact: '#edf1d9', waterEdge: '#ad8754',
    shoreDetails: { stone: ['#82552e76', '#b48b62', '#d9b98a'] },
    shore: DESERT_SHORE, shallowScale: 0.96, glintOpacity: 0.24,
    crossSwellOpacity: 0.43,
    raised: {
      slopeShadow: '117,65,34', slopeLight: '255,229,170',
      slopeShadowStrength: 0.08, slopeLightStrength: 0.085,
      plateauGlaze: 'rgba(255,230,175,0.17)',
    },
  },
  night: {
    outerBank: '#9c8064', wetBank: '#62514b', deepGlaze: 'rgba(4,19,39,0.74)',
    shallow: ['#245b6c', '#3d6f73', '#6f8071'], contact: '#c9d4b9', waterEdge: '#394e43',
    shoreDetails: { stone: ['#41352c88', '#76614b', '#a18870'] },
    shore: DESERT_SHORE, shallowScale: 0.96, glintOpacity: 0.14,
    crossSwellOpacity: 0.43,
    raised: {
      slopeShadow: '30,20,52', slopeLight: '229,173,101',
      slopeShadowStrength: 0.13, slopeLightStrength: 0.105,
      plateauGlaze: 'rgba(95,67,123,0.13)',
    },
  },
} as const satisfies LightingProfiles


export const CITY_TERRAIN_ART = {
  day: {
    outerBank: '#adb2a9', wetBank: '#293b42', deepGlaze: 'rgba(18,43,54,0.43)',
    shallow: ['#315869', '#244655', '#142e3c'], contact: '#9cbdc2', waterEdge: '#0e2430',
    shore: CITY_SHORE, glintOpacity: 0.16, bankScale: 0.52, shallowScale: 0.67,
    crossSwellOpacity: 0.54,
    raised: {
      slopeShadow: '27,36,42', slopeLight: '224,220,196',
      slopeShadowStrength: 0.10, slopeLightStrength: 0.06,
      plateauGlaze: 'rgba(231,238,232,0.23)',
    },
    waterDetail: 'oil-slicks',
  },
  night: {
    outerBank: '#5c686d', wetBank: '#1c2734', deepGlaze: 'rgba(7,24,40,0.72)',
    shallow: ['#1e3d50', '#192f40', '#102131'], contact: '#7e9da5', waterEdge: '#0d1d2b',
    shore: CITY_SHORE, glintOpacity: 0.13, bankScale: 0.52, shallowScale: 0.67,
    crossSwellOpacity: 0.54,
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
