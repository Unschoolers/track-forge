import { isDeepStrictEqual } from 'node:util'
import { lakesideExport } from '../scene-check/fixture.mjs'
import { loadReviewRuntime, prepareReviewCourse } from './review-course.mjs'

const DIRT_FROM = 4
const ICE_FROM = 9
const STREET_AGAIN_FROM = 13
// Both verges appear in the fitted editor and the starting-grid camera.
const VERGES = [
  { x: -182, y: -6 }, { x: -42, y: 226 }, { x: -309, y: 48 },
  { x: -159, y: 259 }, { x: -433, y: 72 }, { x: -322, y: 316 },
]
const MESA = { column: 10, row: -1, radius: 3, upperRadius: 1.6, level: 2 }
const PAINT_SWATH = { y: 216, halfWidth: 224, step: 58, opacity: 0.86 }
const PLACEMENT_WINDOWS = [
  { left: -512, top: -192, right: 320, bottom: 360 },
  { left: -288, top: -448, right: 544, bottom: 296 },
]
const ZONE_SEED = 8
const ZONE_LAYOUTS = {
  forest: { radius: 84, start: { x: -475, y: -66 }, end: { x: -340, y: -56 } },
  'dark-forest': { radius: 100, start: { x: -452, y: 320 }, end: { x: -330, y: 342 } },
  rocky: { radius: 98, start: { x: 294, y: -59 }, end: { x: 357, y: -68 } },
  wetlands: { radius: 84, start: { x: -86, y: -66 }, end: { x: 166, y: -66 } },
  spectators: { radius: 48, start: { x: 213, y: 252 }, end: { x: 361, y: 248 } },
  'city-old-town': { radius: 126, start: { x: -575, y: -46 }, end: { x: -335, y: 40 } },
  'city-downtown': { radius: 142, start: { x: -114, y: -470 }, end: { x: 247, y: -470 } },
  'city-industrial': { radius: 146, start: { x: 622, y: -185 }, end: { x: 651, y: 53 } },
  'city-park': { radius: 106, start: { x: -453, y: 325 }, end: { x: -324, y: 345 } },
}
const KEY_ZONE_FEATURES = new Map([
  ['wetlands', ['reeds', 'lilies']],
  ['spectators', ['crowd']],
  ['city-old-town', ['old-town-block']],
  ['city-downtown', ['downtown-block']],
  ['city-industrial', ['freight-block']],
  ['city-park', ['city-bench']],
])

function roadSurface(index) {
  if (index < DIRT_FROM || index >= STREET_AGAIN_FROM) return 'street'
  return index < ICE_FROM ? 'dirt' : 'ice'
}

function mesaCells() {
  const cells = []
  for (let y = -MESA.radius; y <= MESA.radius; y++) {
    for (let x = -MESA.radius; x <= MESA.radius; x++) {
      const distance = Math.hypot(x, y)
      if (distance > MESA.radius) continue
      const level = distance <= MESA.upperRadius ? { level: MESA.level } : {}
      cells.push({ column: MESA.column + x, row: MESA.row + y, kind: 'hill', ...level })
    }
  }
  return cells
}

function sourceCourse(environment, propKinds) {
  const source = JSON.parse(lakesideExport())
  const { track } = source
  for (const field of ['texturePaint', 'sceneryZones', 'cityscapeAppearance']) delete track[field]
  track.id = `qa-environment-${environment}`
  track.name = `Lakeside · ${environment}`
  track.environmentId = environment
  track.points = track.points.map((point, index) => ({ ...point, surface: roadSurface(index) }))
  track.terrain.cells.push(...mesaCells())
  if (propKinds.length > VERGES.length) throw new Error(`Add a verge position for each ${environment} prop`)
  track.scenery = propKinds.map((kind, index) => ({ kind, ...VERGES[index] }))
  return source
}

function brushRecipe({ environment, materials, zones }, radius, density) {
  const paint = materials.map(({ id }, index) => {
    const y = PAINT_SWATH.y + index * PAINT_SWATH.step
    return { material: id, radius, opacity: PAINT_SWATH.opacity,
      points: [[-PAINT_SWATH.halfWidth, y], [PAINT_SWATH.halfWidth, y]] }
  })
  const zoneStrokes = zones.map(kind => {
    if (!Object.hasOwn(ZONE_LAYOUTS, kind)) throw new Error(`Missing fixture layout for ${environment}/${kind}`)
    const { radius, start, end } = ZONE_LAYOUTS[kind]
    return { kind, radius, density, seed: ZONE_SEED, points: [[start.x, start.y], [end.x, end.y]] }
  })
  return paint.length || zoneStrokes.length ? { environment, paint, zones: zoneStrokes } : null
}

function countBy(items, key) {
  const counts = new Map()
  for (const item of items) {
    const value = key(item)
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return Object.fromEntries(counts)
}

function requireCounts(expected, counts, label) {
  for (const key of expected) {
    if (!Object.hasOwn(counts, key)) throw new Error(`The environment course has no ${label} for ${key}`)
  }
}

function textureSampleCounts(paint, { PAINT_ALPHABET, COVERAGE_BITS }) {
  const materials = []
  for (const { data } of paint) {
    for (const char of data) {
      const code = PAINT_ALPHABET.indexOf(char)
      if (code > 0) materials.push(code >> COVERAGE_BITS)
    }
  }
  return countBy(materials, material => material)
}

function seamRows(paint, { PAINT_GRID, PAINT_ALPHABET, COVERAGE_BITS }) {
  let textureSeamRows = 0
  let textureMixedSeamRows = 0
  for (const left of paint.filter(chunk => chunk.x === -1)) {
    const right = paint.find(chunk => chunk.x === 0 && chunk.y === left.y)
    if (!right) continue
    for (let row = 0; row < PAINT_GRID; row++) {
      const a = PAINT_ALPHABET.indexOf(left.data[(row + 1) * PAINT_GRID - 1])
      const b = PAINT_ALPHABET.indexOf(right.data[row * PAINT_GRID])
      if (a <= 0 || b <= 0) continue
      textureSeamRows++
      if ((a >> COVERAGE_BITS) !== (b >> COVERAGE_BITS)) textureMixedSeamRows++
    }
  }
  return { textureSeamRows, textureMixedSeamRows }
}

function verifyPlacementWindows(plan, placements) {
  if (!plan) return
  for (const bounds of PLACEMENT_WINDOWS) {
    const { left, top, right, bottom } = bounds
    const full = placements.filter(({ x, y }) => x >= left && x <= right && y >= top && y <= bottom)
    if (!full.length || !isDeepStrictEqual(plan.itemsIn(bounds), full)) {
      throw new Error(`The placement window does not match the full course in ${JSON.stringify(bounds)}`)
    }
  }
}

function scenicCounts(track, geometry, catalogs, { materials, zones: kinds }) {
  const { texture, appearance, prepareSceneryZones } = catalogs
  const paint = appearance.activeTexturePaint(track)
  const zones = appearance.activeSceneryZones(track)
  const plan = prepareSceneryZones(track, geometry)
  const placements = plan?.all() ?? []
  verifyPlacementWindows(plan, placements)
  const textureSamplesByMaterial = textureSampleCounts(paint, texture)
  const seam = seamRows(paint, texture)
  const zonesByKind = countBy(zones, cell => cell.kind)
  const placementsByKind = countBy(placements, item => item.kind)
  const placementsByFeature = countBy(placements, item => item.feature)
  requireCounts(materials.map(material => material.id), textureSamplesByMaterial, 'paint samples')
  requireCounts(kinds, zonesByKind, 'painted zone cells')
  requireCounts(kinds, placementsByKind, 'zone placements')
  requireCounts(kinds.flatMap(kind => KEY_ZONE_FEATURES.get(kind) ?? []), placementsByFeature, 'zone features')
  if (materials.length && !seam.textureSeamRows) throw new Error('The environment course has no paint crossing the signed tile seam')
  if (materials.length > 1 && !seam.textureMixedSeamRows) throw new Error('The environment course has no materials meeting at the signed tile seam')
  return { textureChunks: paint.length, textureSamplesByMaterial, ...seam,
    zoneCells: zones.length, zonesByKind, placementsByKind, placementsByFeature }
}

function courseCounts(track, geometry, propKinds) {
  const roadSurfaces = countBy(geometry.ribbon, sample => sample.surface)
  const shorelineCells = track.terrain.cells.filter(cell => cell.kind === 'water').length
  const terraces = countBy(track.terrain.cells.filter(cell => cell.kind === 'hill'), cell => cell.level ?? 1)
  requireCounts([1, MESA.level], terraces, 'hill terraces')
  const propsByKind = countBy(track.scenery ?? [], prop => prop.kind)
  requireCounts(['street', 'dirt', 'ice'], roadSurfaces, 'road sections')
  requireCounts(propKinds, propsByKind, 'manual props')
  if (!shorelineCells || !geometry.path.terrainSurface.contours.some(contour => contour.kind === 'water')) {
    throw new Error('The environment course has no compiled shoreline')
  }
  return { roadSurfaces, shorelineCells, terraces, propsByKind }
}

export async function environmentCourse(server, environment) {
  const [runtime, texture, { MAX_ZONE_DENSITY }, appearance, { buildTrackGeometry }, { prepareSceneryZones }] = await Promise.all([
    loadReviewRuntime(server),
    server.ssrLoadModule('/src/domain/track/texturePaint.ts'),
    server.ssrLoadModule('/src/domain/track/sceneryZones.ts'),
    server.ssrLoadModule('/src/domain/track/environmentAppearance.ts'),
    server.ssrLoadModule('/src/domain/track/trackGeometry.ts'),
    server.ssrLoadModule('/src/presentation/environments/zonePresentation.ts'),
  ])
  const contract = runtime.environmentContract(environment)
  const source = sourceCourse(environment, contract.props)
  source.formatVersion = runtime.trackExportFormatVersion(source.track)
  const recipe = brushRecipe(contract, texture.DEFAULT_TEXTURE_BRUSH.radius, MAX_ZONE_DENSITY)
  const { candidate } = recipe ? await prepareReviewCourse(JSON.stringify(source), recipe, runtime) : { candidate: source }
  const imported = runtime.parseTrackImport(JSON.stringify(candidate))
  if (!imported.ok) throw new Error(imported.message)
  if (imported.track.environmentId !== environment) throw new Error(`The game import did not preserve ${environment}`)
  const geometry = buildTrackGeometry(imported.track)
  const summary = { environment, ...courseCounts(imported.track, geometry, contract.props),
    ...scenicCounts(imported.track, geometry, { texture, appearance, prepareSceneryZones }, contract) }
  return { source, candidate, recipe, summary }
}
