// @vitest-environment jsdom

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import Phaser from 'phaser'
import { bakeDigests } from '../../qa/visual/paintInventory'
import { describe, expect, it, vi } from 'vitest'
import { pngDimensions, webpDimensions } from '@/domain/contentStudio/raster'
import { DIRECTIONAL_PROP_KINDS, SCENERY_VARIANTS } from '@/domain/track/sceneryTransform'
import { GRASS_MATERIALS, type GrassMaterial } from '@/domain/track/texturePaint'
import { normalizeTrackEnvironmentId, SCENERY_KINDS_BY_ENVIRONMENT, type TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { TREE_SEASONS } from '@/domain/track/treeSeason'
import * as groundSun from '@/phaser/rendering/groundSunBake'
import { RaceSun } from '@/phaser/rendering/raceSun'
import { preloadWetRoadNormal } from '@/phaser/rendering/wetRoadMaterial'
import { validateMeadowWaterDimensions, validatePolishAtlas } from '@/presentation/environments/environmentPolishAtlas'
import { DESERT_SHEETS } from '@/presentation/environments/desert/sheets'
import { environmentPaintMaterial, grassPaintMaterial, loadCityPaintMaterials, loadDesertPaintMaterials, loadGrassPaintMaterials, loadKidsRoomPaintMaterials } from '@/presentation/environments/grassPaintMaterials'
import { CITY_DETAIL_ATLASES, DISTRICT_ATLASES } from '@/presentation/environments/districtSheet'
import * as terrainArt from '@/presentation/environments/bakedTerrainArt'
import { GROUND_ART_SIZE } from '@/presentation/environments/meadowBitmapArt'
import { validateRoadAtlasDimensions } from '@/presentation/environments/roadTextureVariants'
import { BROADLEAF_ATLAS, BEDROOM_ATLAS, PLUSH_ATLAS, propSpriteKind, SCENERY_ATLASES, SCENERY_SPRITE_SIZE, sceneryAtlasCell, treeSpriteKind, WOODLAND_ATLAS } from '@/presentation/environments/sceneryBitmapArt'

vi.mock('phaser', () => ({ default: { WEBGL: 2, Scene: class {} } }))

const assets = resolve(dirname(fileURLToPath(import.meta.url)), '../../src/assets')
const textureScopes = ['baked/environments', 'baked/weather', 'environments', 'weather', 'normal-maps/environments', 'normal-maps/weather']
const files = new Set(textureScopes.flatMap(scope => {
  const directory = join(assets, scope)
  if (!existsSync(directory)) return []
  return readdirSync(directory, { withFileTypes: true, recursive: true }).filter(entry => entry.isFile()).map(entry =>
    `${relative(assets, entry.parentPath).split(sep).join('/')}/${entry.name}`)
}))

const environmentDirectories = {
  grass: 'meadow', desert: 'desert', cityscape: 'cityscape', 'kids-room': 'kids-room',
} as const satisfies Record<TrackEnvironmentId, string>
const brushTextures = { 0: 'dry-grass', 1: 'soil', 2: 'gravel' } as const satisfies Record<GrassMaterial, string>
const cityTextures = { 0: 'concrete', 1: 'brick-paving', 2: 'service-asphalt' } as const satisfies Record<GrassMaterial, string>
const desertTextures = { 0: 'sandstone', 1: 'oasis', 2: 'terrazzo' } as const satisfies Record<GrassMaterial, string>
const kidsRoomTextures = { 0: 'hardwood', 1: 'knitted-wool', 2: 'quilt' } as const satisfies Record<GrassMaterial, string>
const expectedProps = {
  grass: ['grass-shrub', 'grass-wildflowers', 'grass-boulder', 'grass-log'],
  desert: ['desert-cactus', 'desert-boulder', 'desert-rock-cluster', 'desert-rock-spire'],
  cityscape: ['city-trash-bin', 'city-bus-stop', 'city-house', 'city-building'],
  'kids-room': ['kids-blocks', 'kids-teddy', 'kids-crayons', 'kids-book', 'kids-dinosaur', 'kids-top'],
} as const
const rotatableToys = ['kids-teddy', 'kids-dinosaur', 'kids-blocks'] as const
const archivedDirectionSheets = ['house-views', 'shelter-views', 'tower-views', 'bin-views'] as const

type Dimensions = readonly [width: number, height: number]
type State = 'offline bake' | 'runtime' | 'file only' | 'stale layout' | 'missing' | 'intentional exception'
interface Coverage {
  readonly diffuse: string
  readonly status: State
  readonly reason: string
  readonly consumer?: 'ground sun' | 'wet road' | 'brush bake'
  readonly scale?: number
  readonly diffuseLayout?: (size: Dimensions) => void
}

const normalPath = (diffuse: string) => `normal-maps/${diffuse.replace(/\.[^.]+$/u, '.png')}`
const matchingSize = ([width, height]: Dimensions, [otherWidth, otherHeight]: Dimensions) => width === otherWidth && height === otherHeight

function imageSize(path: string): Dimensions {
  const bytes = readFileSync(join(assets, path))
  if (path.endsWith('.webp')) return webpDimensions(bytes)
  const dimensions = pngDimensions(bytes)
  if (path.startsWith('normal-maps/')) {
    expect(bytes[24], `${path} channel depth`).toBe(8)
    expect([2, 6], `${path} must encode three normal channels`).toContain(bytes[25])
  }
  return dimensions
}

function inspectNormal(entry: Coverage) {
  const path = normalPath(entry.diffuse)
  if (entry.status === 'intentional exception' && !files.has(path)) {
    return { status: 'intentional exception', reason: entry.reason }
  }
  const diffuse = imageSize(entry.diffuse)
  entry.diffuseLayout?.(diffuse)
  if (!files.has(path)) {
    return { status: 'missing', reason: path }
  }
  const normal = imageSize(path)
  const scale = entry.scale ?? 1
  const expected: Dimensions = [diffuse[0] * scale, diffuse[1] * scale]
  if (!matchingSize(normal, expected)) {
    return { status: 'stale layout', reason: `${path} is ${normal.join('×')}, expected ${expected.join('×')}` }
  }
  if (entry.status === 'offline bake') {
    expect(imageSize(`baked/${entry.diffuse}`), entry.diffuse).toEqual(diffuse)
    return { status: 'offline bake', reason: path }
  }
  return { status: entry.consumer ? 'runtime' : 'file only', reason: path }
}

const environments: Coverage[] = Object.values(environmentDirectories).flatMap(directory => {
  const prefix = `environments/${directory}`
  return [
    { diffuse: `${prefix}/ground.webp`, status: 'runtime', reason: 'Daytime Medium/High race ground', consumer: 'ground sun', scale: .5,
      diffuseLayout: size => expect(size).toEqual([GROUND_ART_SIZE, GROUND_ART_SIZE]) },
    { diffuse: `${prefix}/roads.webp`, status: 'runtime', reason: 'Wet-road shader street/dirt/ice cells on Medium/High WebGL', consumer: 'wet road',
      diffuseLayout: size => validateRoadAtlasDimensions(...size) },
    { diffuse: `${prefix}/polish.webp`, status: 'file only', reason: 'Legacy 2×2 polish sheet. The current terrain material sheets are different files.' },
  ]
})

const brushSets = [
  { directory: 'meadow', names: brushTextures, environment: 'grass', load: loadGrassPaintMaterials, size: GROUND_ART_SIZE },
  { directory: 'cityscape', names: cityTextures, environment: 'cityscape', load: loadCityPaintMaterials, size: GROUND_ART_SIZE },
  { directory: 'desert', names: desertTextures, environment: 'desert', load: loadDesertPaintMaterials, size: GROUND_ART_SIZE },
  { directory: 'kids-room', names: kidsRoomTextures, environment: 'kids-room', load: loadKidsRoomPaintMaterials, size: 512 },
] as const
const brush: Coverage[] = brushSets.flatMap(({ directory, names, size }) => GRASS_MATERIALS.map(({ id }) => ({
  diffuse: `environments/${directory}/${names[id]}.webp`, status: 'runtime', reason: 'Shared daytime brush material bake', consumer: 'brush bake', scale: .5,
  diffuseLayout: dimensions => expect(dimensions).toEqual([size, size]),
})))

const terrain: Coverage[] = [
  { diffuse: 'environments/cityscape/setts.webp', scale: .5, status: 'offline bake', reason: 'Old Town stone street finish' },
  { diffuse: 'environments/terrain/water.webp', scale: .5, status: 'offline bake', reason: 'Current shared water sheet', diffuseLayout: size => validatePolishAtlas('water', ...size) },
  { diffuse: 'environments/terrain/slopes.webp', scale: .5, status: 'offline bake', reason: 'Slope artwork. Use authored geometry for large-scale elevation normals.', diffuseLayout: size => validatePolishAtlas('slope', ...size) },
  { diffuse: 'environments/terrain/summits.webp', scale: .5, status: 'offline bake', reason: 'Summit artwork. Use authored geometry for large-scale elevation normals.', diffuseLayout: size => validatePolishAtlas('summit', ...size) },
  { diffuse: 'environments/terrain/bridges.webp', status: 'offline bake', reason: 'Current shared bridge material sheet', diffuseLayout: size => validatePolishAtlas('bridge', ...size) },
  { diffuse: 'environments/terrain/patches.webp', status: 'offline bake', reason: 'Current shared terrain patch material sheet', diffuseLayout: size => validatePolishAtlas('patch', ...size) },
  { diffuse: 'environments/meadow/water.webp', scale: .5, status: 'offline bake', reason: 'Meadow uses its own tileable water surface', diffuseLayout: size => validateMeadowWaterDimensions(...size) },
  { diffuse: 'environments/meadow/materials.webp', status: 'offline bake', reason: 'Legacy sheet still provides Meadow sand' },
  { diffuse: 'environments/meadow/patches.webp', status: 'offline bake', reason: 'Meadow patch and fallback tree sheet' },
  { diffuse: 'environments/shoulders.webp', scale: .5, status: 'offline bake', reason: 'Shared road shoulder artwork, not part of the road normal sheet' },
  { diffuse: 'weather/snow-ground.webp', scale: .5, status: 'offline bake', reason: 'Repeating snow ground material' },
  { diffuse: 'weather/snow-piles.webp', scale: .5, status: 'offline bake', reason: 'Snow deposit artwork used on road and scenery' },
  { diffuse: 'environments/daylight.webp', status: 'intentional exception', reason: 'Projected color and exposure mask' },
  { diffuse: 'environments/meadow/terrain.webp', status: 'intentional exception', reason: 'Unused legacy terrain sheet' },
  { diffuse: 'environments/desert/materials.webp', status: 'intentional exception', reason: 'Unused legacy material sheet' },
  { diffuse: 'environments/cityscape/materials.webp', status: 'intentional exception', reason: 'Unused legacy material sheet' },
  { diffuse: 'environments/kids-room/materials.webp', status: 'intentional exception', reason: 'Unused legacy material sheet' },
  { diffuse: 'weather/snow-deposits.png', status: 'intentional exception', reason: 'Unused legacy snow sheet' },
]

function sceneryCoverage(): Coverage[] {
  return SCENERY_ATLASES.map(atlas => ({
    diffuse: `environments/scenery/${atlas.id}.webp`,
    status: 'offline bake',
    reason: `Current named frames: ${atlas.kinds.join(', ')}`,
    scale: .5,
    diffuseLayout: size => expect(size).toEqual([
      atlas.columns * SCENERY_SPRITE_SIZE, Math.ceil(atlas.kinds.length / atlas.columns) * SCENERY_SPRITE_SIZE,
    ]),
  }))
}

function atlasNames() {
  const base = Object.entries(expectedProps).map(([atlas, kinds]) => [atlas,
    kinds.flatMap(kind => SCENERY_VARIANTS.map(variant => variant === 1 ? kind : `${kind}-${variant}`)),
  ] as const)
  const seasons = ['summer', 'spring', 'autumn', 'winter'] as const
  const trees = seasons.flatMap(season => SCENERY_VARIANTS.map(variant => {
    const base = season === 'summer' && variant === 1 ? 'tree' : `tree-${season}`
    return variant === 1 ? base : `${base}-${variant}`
  }))
  return new Map<string, readonly string[]>([...base, ['shared', trees]])
}

const district: Coverage[] = Object.values(DISTRICT_ATLASES).map(atlas => ({
  diffuse: `environments/scenery/${atlas.id}.webp`, status: 'offline bake', scale: .5,
  reason: `Cityscape overhead roofs: ${atlas.id}`,
  diffuseLayout: size => expect(size).toEqual([atlas.columns * 192, atlas.rows * 192]),
}))
const cityDetails: Coverage[] = Object.values(CITY_DETAIL_ATLASES).map(atlas => ({
  diffuse: `environments/scenery/${atlas.id}.webp`, status: 'offline bake', scale: .5,
  reason: `Cityscape detail frames: ${atlas.id}`,
  diffuseLayout: size => expect(size).toEqual([atlas.columns * 128, atlas.rows * 128]),
}))
const woodlandAtlases = [WOODLAND_ATLAS, BROADLEAF_ATLAS] as const
const woodland: Coverage[] = woodlandAtlases.map(({ id, columns, rows }) => ({
  diffuse: `environments/scenery/${id}.webp`, status: 'offline bake', scale: .5, reason: 'Woodland scenery frames',
  diffuseLayout: size => expect(size).toEqual([columns * SCENERY_SPRITE_SIZE, rows * SCENERY_SPRITE_SIZE]),
}))
const bedroomAtlases = [BEDROOM_ATLAS, PLUSH_ATLAS] as const
const bedroom: Coverage[] = bedroomAtlases.map(({ id, columns, rows }) => ({
  diffuse: `environments/scenery/${id}.webp`, status: 'offline bake', scale: .5, reason: 'Bedroom scenery zone frames',
  diffuseLayout: size => expect(size).toEqual([columns * SCENERY_SPRITE_SIZE, rows * SCENERY_SPRITE_SIZE]),
}))
// Retain the original direction sheets in the source archive without loading them at runtime.
const archived: Coverage[] = archivedDirectionSheets.map(id => ({
  diffuse: `environments/scenery/${id}.webp`, status: 'offline bake', scale: .5, reason: 'Archived directional views',
}))
const desertAtlases = Object.values(DESERT_SHEETS)
const desert: Coverage[] = desertAtlases.map(sheet => ({
  diffuse: `environments/scenery/${sheet.id}.webp`, status: 'offline bake', scale: .5, reason: 'Desert zone atlas',
  diffuseLayout: size => expect(size).toEqual([sheet.columns * sheet.cell, sheet.rows * sheet.cell]),
}))

const coverage = [...archived, ...environments, ...brush, ...terrain, ...sceneryCoverage(), ...district, ...cityDetails, ...woodland, ...bedroom, ...desert]
const baked = coverage.filter(entry => entry.status === 'offline bake')

describe('world normal map coverage', () => {
  it('classifies every world image and every existing environment normal on disk', () => {
    const classified = new Set(coverage.flatMap(entry => [entry.diffuse, normalPath(entry.diffuse)]))
    for (const entry of baked) classified.add(`baked/${entry.diffuse}`)
    expect([...files].filter(path => !classified.has(path)).sort(), 'Assign a coverage status to these world assets').toEqual([])
    expect(coverage.filter(entry => !files.has(entry.diffuse)).map(entry => entry.diffuse), 'Remove obsolete entries or restore the assets').toEqual([])
  })

  it('binds every baked derivative to the exact source pixels and normals used by the art pipeline', () => {
    const expected = Object.fromEntries(baked.map(({ diffuse }) => [diffuse, bakeDigests(diffuse)]))
    expect(JSON.parse(readFileSync(join(assets, 'baked/sources.json'), 'utf8')),
      'Regenerate world art with scripts/bake-world-lighting.py').toEqual(expected)
  })

  it('uses every terrain and weather bake in the runtime artwork registry', () => {
    const urls = Object.values(terrainArt).map(url => url.split('/baked/')[1]?.split('?')[0])
    expect(urls.sort()).toEqual(terrain.filter(entry => entry.status === 'offline bake').map(entry => entry.diffuse).sort())
  })

  it('classifies the actual atlas slots for all props and seasonal trees', () => {
    expect(DISTRICT_ATLASES).toMatchObject({
      'old-town-block': { id: 'old-town', columns: 4, rows: 3 },
      'downtown-block': { id: 'downtown', columns: 4, rows: 2 },
      'freight-block': { id: 'docks', columns: 4, rows: 3 },
    })
    for (const atlas of Object.values(DISTRICT_ATLASES)) {
      expect(atlas.id).toBe(atlas.url.split('/baked/environments/scenery/')[1]?.split('.webp')[0])
      expect(atlas.url).toMatch(new RegExp(`/baked/environments/scenery/${atlas.id}\\.webp(?:\\?.*)?$`, 'u'))
    }
    expect(CITY_DETAIL_ATLASES).toMatchObject({
      'city-bench': { id: 'park', columns: 4, rows: 1 },
      'city-festival': { id: 'festival', columns: 4, rows: 1 },
    })
    for (const atlas of Object.values(CITY_DETAIL_ATLASES)) {
      expect(atlas.id).toBe(atlas.url.split('/baked/environments/scenery/')[1]?.split('.webp')[0])
      expect(atlas.url).toMatch(new RegExp(`/baked/environments/scenery/${atlas.id}\\.webp(?:\\?.*)?$`, 'u'))
    }
    const expected = atlasNames()
    expect(SCENERY_KINDS_BY_ENVIRONMENT).toEqual(expectedProps)
    expect([...DIRECTIONAL_PROP_KINDS].sort()).toEqual([
      'city-house', 'city-bus-stop', 'city-building', 'city-trash-bin', ...rotatableToys,
    ].sort())
    expect(SCENERY_ATLASES.map(atlas => atlas.id).sort()).toEqual([...expected.keys()].sort())
    for (const atlas of SCENERY_ATLASES) {
      expect(atlas.url, atlas.id).toMatch(new RegExp(`/baked/environments/scenery/${atlas.id}\\.webp(?:\\?.*)?$`, 'u'))
      expect(atlas.kinds, atlas.id).toEqual(expected.get(atlas.id))
    }
    for (const kind of rotatableToys) {
      for (const variant of SCENERY_VARIANTS) {
        const sprite = propSpriteKind(kind, variant)
        expect(sceneryAtlasCell(sprite).atlas.id).toBe('kids-room')
        expect(expected.get('kids-room')).toContain(sprite)
      }
    }
    const trees = TREE_SEASONS.flatMap(season => SCENERY_VARIANTS.map(variant => treeSpriteKind(season, variant)))
    expect([...trees].sort()).toEqual([...(expected.get('shared') ?? [])].sort())
  })

  it('retains archived city direction sheets as offline diffuse and normal pairs', () => {
    expect(archived.map(entry => entry.diffuse).sort()).toEqual(archivedDirectionSheets
      .map(id => `environments/scenery/${id}.webp`).sort())
    for (const entry of archived) {
      expect(inspectNormal(entry), entry.diffuse).toEqual({ status: 'offline bake', reason: normalPath(entry.diffuse) })
    }
  })

  it('binds the woodland, bedroom and desert zone atlases to their offline normal bakes', () => {
    expect(woodlandAtlases.map(atlas => atlas.url.split('/baked/')[1]?.split('?')[0])).toEqual(woodland.map(entry => entry.diffuse))
    expect(bedroomAtlases.map(atlas => atlas.url.split('/baked/')[1]?.split('?')[0])).toEqual(bedroom.map(entry => entry.diffuse))
    expect(desertAtlases.map(atlas => atlas.url.split('/baked/')[1]?.split('?')[0])).toEqual(desert.map(entry => entry.diffuse))
  })

  it.each(coverage)('$status · $diffuse', entry => {
    const actual = inspectNormal(entry)
    expect(actual.status, `${entry.diffuse}: ${entry.reason}. ${actual.reason}`).toBe(entry.status)
  })

  it('selects each environment’s actual ground and wet-road files in runtime preload', () => {
    for (const [key, directory] of Object.entries(environmentDirectories)) {
      const environment = normalizeTrackEnvironmentId(key)
      expect(environment).toBe(key)
      const image = vi.fn<(key: string, url: string) => void>()
      const scene = Object.assign(new Phaser.Scene(), { textures: { exists: () => false }, load: { image }, game: { renderer: { type: Phaser.WEBGL } } })
      new RaceSun(scene, environment, { angle: 0, intensity: 1, ambient: .5, selfShadow: false }).preload()
      preloadWetRoadNormal(scene, environment, 'thunderstorm', 'medium')
      expect(image).toHaveBeenCalledWith('race-sun-normal-ground', expect.stringContaining(`/normal-maps/environments/${directory}/ground.png`))
      expect(image).toHaveBeenCalledWith(`weather-road-normal-${environment}`, expect.stringContaining(`/normal-maps/environments/${directory}/roads.png`))
    }
  })

  it.each(brushSets)('loads and caches the $environment brush normals for daytime lighting', async ({ directory, environment, load, names }) => {
    const bake = vi.spyOn(groundSun, 'bakeGroundSun').mockImplementation(() => document.createElement('canvas'))
    const loadImage = vi.fn(async (url: string) => {
      const image = document.createElement('img')
      image.dataset.asset = url
      return image
    })
    try {
      await load(loadImage)
      for (const { id } of GRASS_MATERIALS) {
        const stem = names[id]
        const daylight = environmentPaintMaterial(id, true, environment)
        expect(environmentPaintMaterial(id, true, environment)).toBe(daylight)
        const [diffuse, normal] = bake.mock.lastCall ?? []
        expect(environmentPaintMaterial(id, false, environment)).toBe(diffuse)
        if (environment === 'grass') expect(grassPaintMaterial(id, false)).toBe(diffuse)
        expect(diffuse?.dataset.asset).toContain(`/assets/environments/${directory}/${stem}.webp`)
        expect(normal?.dataset.asset).toContain(`/assets/normal-maps/environments/${directory}/${stem}.png`)
      }
      expect(loadImage).toHaveBeenCalledTimes(GRASS_MATERIALS.length * 2)
      expect(bake).toHaveBeenCalledTimes(GRASS_MATERIALS.length)
    } finally {
      bake.mockRestore()
    }
  })
})
