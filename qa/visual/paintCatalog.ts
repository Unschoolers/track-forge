import { DISTRICT_FINISHES } from '@/presentation/environments/districtCatalog'
import { districtPigment, paintDistrictPixels } from '@/presentation/environments/districtPaint'
import { CITY_SHEETS, type CitySheetFeature } from '@/presentation/environments/districtSheet'
import { SCENERY_ATLASES, SCENERY_SPRITE_SIZE, WOODLAND_ATLAS } from '@/presentation/environments/sceneryBitmapArt'
import type { PaintPolicy } from './paintCheck'

export interface PaintAsset {
  readonly path: string
  readonly baked?: string
  readonly grid?: { readonly columns: number; readonly rows: number; readonly cell: number }
  readonly feature?: string
  readonly policy: PaintPolicy
}

const FIXED = { mode: 'fixed' } as const

// A fixed declaration applies to each frame. Even a purple flower stays fixed.
function fixedFiles(paths: readonly string[], baked = false): PaintAsset[] {
  return paths.map(path => ({ path: `${path}.webp`, ...(baked ? { baked: `/src/assets/baked/environments/${path}.webp` } : {}), policy: FIXED }))
}

const fixedTerrain = [
  ...fixedFiles(['daylight', 'meadow/terrain', 'cityscape/materials', 'desert/materials', 'kids-room/materials']),
  ...fixedFiles(['meadow', 'cityscape', 'desert', 'kids-room'].flatMap(theme =>
    ['ground', 'polish', 'roads'].map(file => `${theme}/${file}`))),
  ...fixedFiles(['meadow/dry-grass', 'meadow/gravel', 'meadow/soil', 'cityscape/brick-paving', 'cityscape/concrete', 'cityscape/service-asphalt']),
  ...fixedFiles(['shoulders', 'meadow/patches', 'meadow/water', 'meadow/materials', 'cityscape/setts',
    'terrain/bridges', 'terrain/patches', 'terrain/slopes', 'terrain/summits', 'terrain/water'], true),
]

const spritePolicies = {
  grass: FIXED, cityscape: FIXED, shared: FIXED, desert: FIXED, 'kids-room': FIXED, 'toy-views': FIXED, 'block-views': FIXED,
} satisfies Record<(typeof SCENERY_ATLASES)[number]['id'], PaintPolicy>

// Archived directional views still live in the art pipeline.
const fixedScenery: PaintAsset[] = [
  ...fixedFiles(['scenery/bin-views', 'scenery/house-views', 'scenery/shelter-views', 'scenery/tower-views'], true),
  ...SCENERY_ATLASES.map(({ id, url, columns, kinds }) => ({
    path: `scenery/${id}.webp`, baked: url, policy: spritePolicies[id],
    grid: { cell: SCENERY_SPRITE_SIZE, columns, rows: Math.ceil(kinds.length / columns) },
  })),
  { path: `scenery/${WOODLAND_ATLAS.id}.webp`, baked: WOODLAND_ATLAS.url, policy: FIXED,
    grid: { ...WOODLAND_ATLAS, cell: SCENERY_SPRITE_SIZE } },
]

function district(feature: CitySheetFeature): PaintAsset {
  const sheet = CITY_SHEETS[feature]
  return {
    feature, path: `scenery/${sheet.id}.webp`, baked: sheet.url, grid: sheet,
    policy: {
      mode: 'magenta', finishCount: DISTRICT_FINISHES,
      name: (variant, finish) => districtPigment(feature, variant, finish).name,
      apply: (pixels, variant, finish) => paintDistrictPixels(pixels, feature, variant, finish),
    },
  }
}

const districtAssets = {
  'old-town-block': district('old-town-block'),
  'downtown-block': district('downtown-block'),
  'freight-block': district('freight-block'),
  'city-bench': district('city-bench'),
  'city-festival': district('city-festival'),
} satisfies Record<CitySheetFeature, PaintAsset>

export const PAINT_ASSETS: readonly PaintAsset[] = [...fixedTerrain, ...fixedScenery, ...Object.values(districtAssets)]
export const PAINT_FEATURES = new Set(PAINT_ASSETS.flatMap(asset => asset.feature ? [asset.feature] : []))
