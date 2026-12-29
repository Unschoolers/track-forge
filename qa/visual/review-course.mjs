import { isDeepStrictEqual } from 'node:util'

const POINT_DIMENSIONS = 2
const MAX_STROKES = 256
const MAX_POINTS_PER_STROKE = 1024
const MAX_ZONE_RADIUS = 256
const MAX_WORLD_COORDINATE = 10_000_000
const APPEARANCE_FIELDS = ['texturePaint', 'sceneryZones']
const APPEARANCE_KEY = new Map([['grass', null], ['cityscape', 'cityscapeAppearance']])

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function between(value, minimum, maximum) {
  return Number.isFinite(value) && value >= minimum && value <= maximum
}

function validPoint(point) {
  return Array.isArray(point) && point.length === POINT_DIMENSIONS &&
    point.every(value => between(value, -MAX_WORLD_COORDINATE, MAX_WORLD_COORDINATE))
}

function validatePath(stroke, radiusLimit, label) {
  if (!object(stroke) || !between(stroke.radius, 1, radiusLimit) ||
      !Array.isArray(stroke.points) || !stroke.points.length || stroke.points.length > MAX_POINTS_PER_STROKE ||
      !stroke.points.every(validPoint)) throw new Error(`Invalid radius or path in ${label}`)
  return { points: stroke.points }
}

function requireStrokes(value, label) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_STROKES) throw new Error(`Invalid ${label} stroke list`)
  return value
}

function paintBrush(stroke, materials) {
  if (!Number.isInteger(stroke.material) || !materials.includes(stroke.material) || !between(stroke.opacity, 0, 1)) {
    throw new Error('Invalid texture material or opacity')
  }
  return { material: stroke.material, radius: stroke.radius, opacity: stroke.opacity }
}

function zoneBrush(stroke, kinds, runtime) {
  if (!kinds.includes(stroke.kind) || !runtime.isZoneDensity(stroke.density) || !runtime.isZoneSeed(stroke.seed)) throw new Error('Invalid zone kind, density or seed')
  return { kind: stroke.kind, radius: stroke.radius, density: stroke.density, seed: stroke.seed }
}

function appearanceKey(environment) {
  if (!APPEARANCE_KEY.has(environment)) throw new Error(`No painted appearance support for ${environment}`)
  return APPEARANCE_KEY.get(environment)
}

function layerPath(environment, rawTrack) {
  const key = appearanceKey(environment)
  if (!key) return rawTrack
  const layer = rawTrack[key]
  if (layer === undefined) return {}
  if (!object(layer)) throw new Error(`Invalid ${key}`)
  return layer
}

function applyStrokes(base, descriptors, Stroke, finish) {
  let layer = base
  for (const [index, { brush, points }] of descriptors.entries()) {
    const action = new Stroke(brush, layer)
    for (const [x, y] of points) {
      const rejection = action.add({ x, y })
      if (rejection) throw new Error(`Brush stroke ${index + 1} (${brush.kind ?? brush.material}) rejected: ${rejection}`)
    }
    layer = finish(action) ?? layer
  }
  return layer
}

function sortedLayer(layer) {
  if (layer !== undefined && !Array.isArray(layer)) throw new Error('Invalid appearance layer')
  return [...(layer ?? [])].sort((a, b) => a.y - b.y || a.x - b.x)
}

function verifyLayer(rawLayer, decodedLayer, label) {
  if (!isDeepStrictEqual(sortedLayer(rawLayer), sortedLayer(decodedLayer))) {
    throw new Error(`The game import did not preserve ${label}`)
  }
}

function verifyAppearance(before, decodedTrack, environment) {
  const decoded = layerPath(environment, decodedTrack)
  for (const field of APPEARANCE_FIELDS) verifyLayer(before[field], decoded[field], field)
}

function sourceAppearance(track, environment, runtime) {
  const layer = layerPath(environment, track)
  if (!object(layer.sceneryZones)) return layer
  const sceneryZones = runtime.decodeSceneryZones(layer.sceneryZones, environment)
  if (!sceneryZones) throw new Error('The game import did not preserve sceneryZones')
  return { ...layer, sceneryZones }
}

function encodeZones(zones, environment, runtime) {
  const layer = { sceneryZones: zones }
  if (environment === 'cityscape') return runtime.encodeTrackZones({ cityscapeAppearance: layer }).cityscapeAppearance.sceneryZones
  return runtime.encodeTrackZones(layer).sceneryZones
}

function writeLayer(target, key, value) {
  if (!Array.isArray(value) || value.length) target[key] = value
  else delete target[key]
}

function withAppearance(track, environment, paint, zones) {
  const next = { ...track }
  const key = appearanceKey(environment)
  const layer = key ? { ...layerPath(environment, track) } : next
  writeLayer(layer, 'texturePaint', paint)
  writeLayer(layer, 'sceneryZones', zones)
  if (key) {
    if (Object.keys(layer).length) next[key] = layer
    else delete next[key]
  }
  return next
}

function decodeLegacy(source, runtime) {
  const result = runtime.parseTrackImport(JSON.stringify(source))
  if (!result.ok) throw new Error(result.message)
  return result.track
}

/** Verify the original first, then produce a deterministic unsigned local course.
 * Never edit or re-sign the source; creator ghost challenges remain with it. */
async function localCourse(content, runtime) {
  const imported = await runtime.parseSharedTrackImport(content)
  if (!imported.ok) throw new Error(imported.message)
  const verified = JSON.parse(imported.signedSource ?? content)
  if (verified.format !== runtime.TRACK_EXPORT_FORMAT || !object(verified.track)) throw new Error('Expected a verified course export')
  const track = { ...verified.track }
  for (const key of ['creatorChallenge', 'signedSource', 'signedChallengeSource', 'inboxCourse', 'inboxChallengeOrigin']) delete track[key]
  return { format: runtime.TRACK_EXPORT_FORMAT, formatVersion: runtime.trackExportFormatVersion(track), track }
}

function describeStrokes(recipe, runtime) {
  const kinds = runtime.kindsForEnvironment(recipe.environment)
  const materials = runtime.materialsForEnvironment(recipe.environment)
  const paint = requireStrokes(recipe.paint, 'paint').map(stroke => {
    const { points } = validatePath(stroke, runtime.maxTextureRadius, 'paint stroke')
    return { points, brush: paintBrush(stroke, materials) }
  })
  const zones = requireStrokes(recipe.zones, 'zone').map(stroke => {
    const { points } = validatePath(stroke, MAX_ZONE_RADIUS, 'zone stroke')
    return { points, brush: zoneBrush(stroke, kinds, runtime) }
  })
  if (!paint.length && !zones.length) throw new Error('Recipe needs at least one stroke')
  return { paint, zones }
}

function countBy(items, key) {
  const counts = new Map()
  for (const item of items) counts.set(item[key], (counts.get(item[key]) ?? 0) + 1)
  return Object.fromEntries(counts)
}

export async function prepareReviewCourse(content, recipe, runtime) {
  if (!object(recipe) || typeof recipe.environment !== 'string') throw new Error('Recipe needs an environment')
  const source = await localCourse(content, runtime)
  const decoded = decodeLegacy(source, runtime)
  const environment = decoded.environmentId
  if (environment !== recipe.environment) throw new Error(`Recipe environment does not match ${environment}`)
  verifyAppearance(sourceAppearance(source.track, environment, runtime), decoded, environment)
  const strokes = describeStrokes(recipe, runtime)
  const { texturePaint = [], sceneryZones = [] } = layerPath(environment, decoded)
  const paint = applyStrokes(texturePaint, strokes.paint, runtime.TextureStroke, action => action.preview())
  const zones = applyStrokes(sceneryZones, strokes.zones, runtime.ZoneStroke, action => action.materialize())
  if (isDeepStrictEqual(texturePaint, paint) && isDeepStrictEqual(sceneryZones, zones)) throw new Error('Recipe did not change the course appearance')
  const candidate = { ...source, track: withAppearance(source.track, environment, paint, encodeZones(zones, environment, runtime)) }
  verifyAppearance({ texturePaint: paint, sceneryZones: zones }, decodeLegacy(candidate, runtime), environment)
  return { source, candidate, summary: {
    environment, textureChunks: paint.length, zoneCells: zones.length,
    zonesByKind: countBy(zones, 'kind'),
  } }
}

export async function loadReviewRuntime(server) {
  const [texture, zone, imports, codec, catalog, kinds, zoneCodec] = await Promise.all([
    server.ssrLoadModule('/src/domain/editor/textureBrush.ts'),
    server.ssrLoadModule('/src/domain/editor/zoneBrush.ts'),
    server.ssrLoadModule('/src/application/library/trackImport.ts'),
    server.ssrLoadModule('/src/domain/track/trackCodec.ts'),
    server.ssrLoadModule('/src/domain/track/texturePaint.ts'),
    server.ssrLoadModule('/src/domain/track/sceneryZones.ts'),
    server.ssrLoadModule('/src/domain/track/sceneryZonesCodec.ts'),
  ])
  return {
    TextureStroke: texture.TextureStroke, ZoneStroke: zone.ZoneStroke,
    parseSharedTrackImport: imports.parseSharedTrackImport, parseTrackImport: imports.parseTrackImport,
    TRACK_EXPORT_FORMAT: codec.TRACK_EXPORT_FORMAT, trackExportFormatVersion: codec.trackExportFormatVersion,
    encodeTrackZones: zoneCodec.encodeTrackZones, decodeSceneryZones: zoneCodec.decodeSceneryZones,
    maxTextureRadius: Math.max(...catalog.TEXTURE_SIZES.map(size => size.radius)),
    materialsForEnvironment: environment => [...catalog.textureMaterialsForEnvironment(environment).map(item => item.id), catalog.ERASE_TEXTURE],
    kindsForEnvironment: environment => [...kinds.zoneKindsForEnvironment(environment), 'erase'],
    isZoneDensity: kinds.isZoneDensity, isZoneSeed: kinds.isZoneSeed,
  }
}
