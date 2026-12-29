import { isDeepStrictEqual } from 'node:util'
import { lakesideExport } from '../scene-check/fixture.mjs'
import { loadReviewRuntime, prepareReviewCourse } from './review-course.mjs'

const DIRT_FROM = 4
const ICE_FROM = 9
const STREET_AGAIN_FROM = 13
const ROAD_TRANSITIONS = ['street → dirt', 'dirt → ice', 'ice → street']
// Both verges appear in the fitted editor and the starting-grid camera.
const VERGES = [
  { x: -182, y: -6 }, { x: -42, y: 226 }, { x: -309, y: 48 },
  { x: -159, y: 259 }, { x: -433, y: 72 }, { x: -322, y: 316 },
]
// Leave both Strip frontages open for generated resorts.
const DESERT_VERGES = [{ x: -409, y: 65 }, { x: -360, y: 88 }, { x: 264, y: -123 }, { x: 339, y: -77 }]
const MESA = { column: 10, row: -1, radius: 3, upperRadius: 1.6, level: 2 }
const PAINT_SWATH = { y: 216, halfWidth: 224, step: 58, opacity: 0.86 }
// The Strip fronts the starting verge. The other materials join its far side.
const DESERT_PAINT_ROWS = [332, 274, 216]
const PLACEMENT_WINDOWS = [
  { left: -512, top: -192, right: 320, bottom: 360 },
  { left: -288, top: -448, right: 544, bottom: 296 },
]
const COAST = { column: -14, row: 12, width: 28, depth: 8 }

function coastCells() {
  return Array.from({ length: COAST.width * COAST.depth }, (_, index) => ({
    column: COAST.column + index % COAST.width, row: COAST.row + Math.floor(index / COAST.width), kind: 'water',
  }))
}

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
  for (const field of ['texturePaint', 'sceneryZones', 'cityscapeAppearance', 'desertAppearance', 'kidsRoomAppearance']) delete track[field]
  track.id = `qa-environment-${environment}`
  track.name = `Lakeside · ${environment}`
  track.environmentId = environment
  track.points = track.points.map((point, index) => ({ ...point, surface: roadSurface(index) }))
  track.terrain.cells.push(...mesaCells(), ...coastCells())
  const verges = environment === 'desert' ? DESERT_VERGES : VERGES
  if (propKinds.length > verges.length) throw new Error(`Add a verge position for each ${environment} prop`)
  track.scenery = propKinds.map((kind, index) => ({ kind, ...verges[index] }))
  return source
}

function brushRecipe({ environment, materials }, radius, examples) {
  const paint = materials.map(({ id }, index) => {
    const y = environment === 'desert' ? DESERT_PAINT_ROWS[index] : PAINT_SWATH.y + index * PAINT_SWATH.step
    return { material: id, radius, opacity: PAINT_SWATH.opacity,
      points: [[-PAINT_SWATH.halfWidth, y], [PAINT_SWATH.halfWidth, y]] }
  })
  const zones = examples.flatMap(example => example.strokes)
  return paint.length || zones.length ? { environment, paint, zones } : null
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
    if (!Object.hasOwn(counts, key) || counts[key] < 1) throw new Error(`The environment course has no ${label} for ${key}`)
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

function scenicCounts(track, geometry, catalogs, { materials, zones: kinds }, examples) {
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
  for (const { kind, required } of examples) {
    const features = countBy(placements.filter(item => item.kind === kind), item => item.feature)
    requireCounts(required, features, `${kind} placements`)
  }
  if (materials.length && !seam.textureSeamRows) throw new Error('The environment course has no paint crossing the signed tile seam')
  if (materials.length > 1 && !seam.textureMixedSeamRows) throw new Error('The environment course has no materials meeting at the signed tile seam')
  return { textureChunks: paint.length, textureSamplesByMaterial, ...seam,
    zoneCells: zones.length, zonesByKind, placementsByKind, placementsByFeature }
}

function courseCounts(track, geometry, propKinds, roadSurfaceBlends) {
  const roadSurfaces = countBy(geometry.ribbon, sample => sample.surface)
  const roadTransitions = countBy(roadSurfaceBlends(geometry.path).values(), ({ before, after }) => `${before} → ${after}`)
  const shorelineCells = track.terrain.cells.filter(cell => cell.kind === 'water').length
  const terraces = countBy(track.terrain.cells.filter(cell => cell.kind === 'hill'), cell => cell.level ?? 1)
  requireCounts([1, MESA.level], terraces, 'hill terraces')
  const propsByKind = countBy(track.scenery ?? [], prop => prop.kind)
  requireCounts(['street', 'dirt', 'ice'], roadSurfaces, 'road sections')
  requireCounts(ROAD_TRANSITIONS, roadTransitions, 'compiled road material transitions')
  requireCounts(propKinds, propsByKind, 'manual props')
  const { contours, visualLevelTwoContours } = geometry.path.terrainSurface
  const terrainContours = countBy(contours, contour => contour.kind)
  terrainContours.upperHill = visualLevelTwoContours?.length ?? 0
  requireCounts(['water', 'hill', 'upperHill'], terrainContours, 'compiled terrain contours')
  return { roadSurfaces, roadTransitions, shorelineCells, terraces, terrainContours, propsByKind }
}

function addRoadDecorations(track, choices) {
  if (choices.length >= track.points.length) throw new Error('Paint every permitted road decoration on its own section')
  return { ...track, points: track.points.map((point, index) => {
    const decoration = choices[index]
    return decoration ? { ...point, decoration } : point
  }) }
}

function decorationCounts(track, geometry, choices, buildRoadDecorations) {
  const counts = countBy(track.points.filter(point => point.decoration), point => point.decoration)
  requireCounts(choices, counts, 'imported road decorations')
  return Object.fromEntries(choices.map(style => {
    const points = track.points.map(point => ({ ...point, decoration: point.decoration === style ? style : undefined }))
    const day = buildRoadDecorations(geometry, points, false).filter(mark => mark.polygons.length).length
    const night = buildRoadDecorations(geometry, points, true).filter(mark => mark.polygons.length).length
    if (!day || !night) throw new Error(`The environment course has no compiled road markings for ${style} in both lighting modes`)
    return [style, { day, night }]
  }))
}

async function loadCourseCatalogs(server) {
  const [runtime, texture, { zoneExamples }, appearance, { buildTrackGeometry }, { prepareSceneryZones },
    { roadSurfaceBlends }, { zoneDefinition, decorationChoicesForEnvironment }, { auditZonePropArtwork }, { buildRoadDecorations }] = await Promise.all([
    loadReviewRuntime(server),
    server.ssrLoadModule('/src/domain/track/texturePaint.ts'),
    server.ssrLoadModule('/qa/visual/zoneExamples.ts'),
    server.ssrLoadModule('/src/domain/track/environmentAppearance.ts'),
    server.ssrLoadModule('/src/domain/track/trackGeometry.ts'),
    server.ssrLoadModule('/src/presentation/environments/zonePresentation.ts'),
    server.ssrLoadModule('/src/presentation/environments/roadSurfaceBlend.ts'),
    server.ssrLoadModule('/src/presentation/environments/zones/index.ts'),
    server.ssrLoadModule('/qa/visual/zonePropArtworkAudit.ts'),
    server.ssrLoadModule('/src/presentation/roadDecorations.ts'),
  ])
  return { runtime, texture, zoneExamples, appearance, buildTrackGeometry, prepareSceneryZones,
    roadSurfaceBlends, zoneDefinition, decorationChoicesForEnvironment, auditZonePropArtwork, buildRoadDecorations }
}

function zoneContracts({ environment, zones }, zoneDefinition) {
  return Object.fromEntries(zones.map(kind => {
    const { terrain, trackDecorations } = zoneDefinition(environment, kind)
    return [kind, { terrain, trackDecorations }]
  }))
}

export async function environmentCourse(server, environment) {
  const catalogs = await loadCourseCatalogs(server)
  const { runtime, texture, zoneExamples, appearance, buildTrackGeometry, roadSurfaceBlends,
    zoneDefinition, decorationChoicesForEnvironment, auditZonePropArtwork, buildRoadDecorations } = catalogs
  const contract = runtime.environmentContract(environment)
  const source = sourceCourse(environment, contract.props)
  source.formatVersion = runtime.trackExportFormatVersion(source.track)
  const examples = zoneExamples(environment, contract.zones)
  const recipe = brushRecipe(contract, texture.DEFAULT_TEXTURE_BRUSH.radius, examples)
  const { candidate } = recipe ? await prepareReviewCourse(JSON.stringify(source), recipe, runtime) : { candidate: source }
  const painted = runtime.parseTrackImport(JSON.stringify(candidate))
  if (!painted.ok) throw new Error(painted.message)
  const choices = decorationChoicesForEnvironment(environment, appearance.activeSceneryZones(painted.track))
  source.track = addRoadDecorations(source.track, choices)
  if (candidate !== source) candidate.track = addRoadDecorations(candidate.track, choices)
  const imported = runtime.parseTrackImport(JSON.stringify(candidate))
  if (!imported.ok) throw new Error(imported.message)
  if (imported.track.environmentId !== environment) throw new Error(`The game import did not preserve ${environment}`)
  const geometry = buildTrackGeometry(imported.track)
  const artwork = auditZonePropArtwork(environment)
  if (artwork.newConflicts.length) throw new Error(`${environment} has ${artwork.newConflicts.length} new zone and manual prop artwork conflicts`)
  const summary = { environment, ...courseCounts(imported.track, geometry, contract.props, roadSurfaceBlends),
    roadDecorations: decorationCounts(imported.track, geometry, choices, buildRoadDecorations),
    ...scenicCounts(imported.track, geometry, catalogs, contract, examples), zoneContracts: zoneContracts(contract, zoneDefinition), artwork }
  return { source, candidate, recipe, summary }
}
