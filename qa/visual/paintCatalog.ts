import { DESERT_SHEETS, OUTPOST_PALETTE, outpostPigment, paintOutpost } from '@/presentation/environments/desert/sheets'
import { DISTRICT_FINISHES } from '@/presentation/environments/districtCatalog'
import { districtPigment, paintDistrictPixels } from '@/presentation/environments/districtPaint'
import { CITY_SHEETS, type CitySheetFeature } from '@/presentation/environments/districtSheet'
import { paintPlushPixels, PLUSH_FINISHES, plushFinishName } from '@/presentation/environments/kidsRoom/plushPaint'
import { BROADLEAF_ATLAS, BEDROOM_ATLAS, PLUSH_ATLAS, SCENERY_ATLASES, SCENERY_SPRITE_SIZE, WOODLAND_ATLAS } from '@/presentation/environments/sceneryBitmapArt'
import { HALF_SCALE, type NormalPolicy } from './normalCheck'
import type { PaintPolicy } from './paintCheck'

export interface PaintAsset {
  readonly path: string
  readonly baked?: string
  readonly grid?: { readonly columns: number; readonly rows: number; readonly cell?: number }
  readonly feature?: string
  readonly normal: NormalPolicy
  readonly policy: PaintPolicy
}

const FIXED = { mode: 'fixed' } as const

const HALF = { kind: 'height', scale: HALF_SCALE } as const
const FULL = { kind: 'height', scale: 1 } as const
const WAVE = { kind: 'wave', scale: HALF_SCALE } as const
// The legacy polish sheet begins with water. Its other three cells follow image height.
const POLISH = { ...FULL, cells: ['wave', 'height', 'height', 'height'] } as const
const FOUR = { columns: 2, rows: 2 }

export function normalPath(path: string): string {
  return path.replace(/\.[^.]+$/u, '.png')
}

// A fixed color policy still requires an explicit lighting contract.
function fixedFiles(paths: readonly string[], normal: NormalPolicy, grid?: PaintAsset['grid'], baked = false): PaintAsset[] {
  return paths.map(path => ({
    path: `${path}.webp`, policy: FIXED, normal, ...(grid && { grid }),
    ...(baked && { baked: `/src/assets/baked/environments/${path}.webp` }),
  }))
}

const fixedTerrain = [
  ...fixedFiles(['daylight'], { kind: 'none', reason: 'Daylight exposure mask' }),
  ...fixedFiles(['meadow/terrain', 'cityscape/materials', 'desert/materials', 'kids-room/materials'],
    { kind: 'none', reason: 'Retired artwork' }),
  ...['meadow', 'cityscape', 'desert', 'kids-room'].flatMap(theme => [
    ...fixedFiles([`${theme}/ground`], HALF),
    ...fixedFiles([`${theme}/polish`], POLISH, FOUR),
    ...fixedFiles([`${theme}/roads`], FULL, { columns: 3, rows: 1 }),
  ]),
  ...fixedFiles(['meadow/dry-grass', 'meadow/gravel', 'meadow/soil', 'cityscape/brick-paving', 'cityscape/concrete', 'cityscape/service-asphalt'], HALF),
  ...fixedFiles(['desert/sandstone', 'desert/oasis', 'desert/terrazzo'], HALF),
  ...fixedFiles(['kids-room/hardwood', 'kids-room/knitted-wool', 'kids-room/quilt'], HALF, { columns: 1, rows: 1, cell: 512 }),
  ...fixedFiles(['shoulders'], HALF, { columns: 8, rows: 1 }, true),
  ...fixedFiles(['meadow/patches', 'meadow/materials', 'terrain/bridges', 'terrain/patches'], FULL, FOUR, true),
  ...fixedFiles(['terrain/slopes', 'terrain/summits'], HALF, FOUR, true),
  ...fixedFiles(['cityscape/setts'], HALF, undefined, true),
  ...fixedFiles(['meadow/water'], WAVE, undefined, true),
  ...fixedFiles(['terrain/water'], WAVE, FOUR, true),
]

const spritePolicies = {
  grass: FIXED, cityscape: FIXED, shared: FIXED, desert: FIXED, 'kids-room': FIXED,
} satisfies Record<(typeof SCENERY_ATLASES)[number]['id'], PaintPolicy>

// Archived directional views still live in the art pipeline.
const fixedScenery: PaintAsset[] = [
  ...fixedFiles(['scenery/bin-views'], HALF, { columns: 4, rows: 2 }, true),
  ...fixedFiles(['scenery/house-views', 'scenery/shelter-views', 'scenery/tower-views'], HALF, { columns: 4, rows: 3 }, true),
  ...SCENERY_ATLASES.map(({ id, url, columns, kinds }) => ({
    path: `scenery/${id}.webp`, baked: url, normal: HALF, policy: spritePolicies[id],
    grid: { cell: SCENERY_SPRITE_SIZE, columns, rows: Math.ceil(kinds.length / columns) },
  })),
  ...[WOODLAND_ATLAS, BROADLEAF_ATLAS, BEDROOM_ATLAS].map(({ id, url, columns, rows }) => ({
    path: `scenery/${id}.webp`, baked: url, normal: HALF, policy: FIXED,
    grid: { columns, rows, cell: SCENERY_SPRITE_SIZE },
  })),
  ...[DESERT_SHEETS.habitat, DESERT_SHEETS.strip, DESERT_SHEETS.walls].map(sheet => ({
    path: `scenery/${sheet.id}.webp`, baked: sheet.url, grid: sheet, policy: FIXED, normal: HALF,
  })),
]

const plush: PaintAsset = {
  feature: 'kids-teddy', path: `scenery/${PLUSH_ATLAS.id}.webp`, baked: PLUSH_ATLAS.url, normal: HALF,
  grid: { columns: PLUSH_ATLAS.columns, rows: PLUSH_ATLAS.rows, cell: SCENERY_SPRITE_SIZE },
  policy: {
    mode: 'magenta', finishCount: PLUSH_FINISHES,
    name: (_variant, finish) => plushFinishName(finish),
    apply: (pixels, _variant, finish) => paintPlushPixels(pixels, finish),
  },
}

function district(feature: CitySheetFeature): PaintAsset {
  const sheet = CITY_SHEETS[feature]
  return {
    feature, path: `scenery/${sheet.id}.webp`, baked: sheet.url, grid: sheet, normal: HALF,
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

const outposts: PaintAsset = {
  feature: 'desert-outposts', path: 'scenery/desert-outposts.webp', baked: DESERT_SHEETS.outposts.url,
  grid: DESERT_SHEETS.outposts, normal: HALF,
  policy: {
    mode: 'magenta', finishCount: OUTPOST_PALETTE.length,
    name: (_, finish) => outpostPigment(finish).name,
    apply: (pixels, _, finish) => paintOutpost(pixels, finish),
  },
}

export const PAINT_ASSETS: readonly PaintAsset[] = [...fixedTerrain, ...fixedScenery, plush, ...Object.values(districtAssets), outposts]
export const PAINT_FEATURES = new Set(PAINT_ASSETS.flatMap(asset => asset.feature ? [asset.feature] : []))
