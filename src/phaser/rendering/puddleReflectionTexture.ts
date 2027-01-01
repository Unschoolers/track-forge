import type Phaser from 'phaser'
import type { Track } from '@/domain/model'
import { activeSceneryZones } from '@/domain/track/environmentAppearance'
import { citySidewalks, type WalkLight } from '@/presentation/environments/citySidewalk'
import { roomRoadside } from '@/presentation/environments/kidsRoom/roadside'
import { roadsideZones } from '@/presentation/environments/roadsideZones'
import { buildRoadRibbonQuads } from '@/presentation/environments/roadRibbonQuads'
import { buildRoadRibbon, type TrackGeometry } from '@/domain/track/trackGeometry'
import type { ZoneItem } from '@/presentation/environments/zoneItem'
import { createZoneStamp, zoneSpriteRotation, ZONE_STAMP_SCALE } from '@/presentation/environments/zoneStamps'
import { sceneryRotation, sceneryScale, TREE_SIZE } from '@/domain/track/sceneryTransform'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { getTrackEnvironment } from '@/presentation/environments'
import { getSceneryAtlas, SCENERY_SPRITE_SIZE, raceTreeSpriteKind, sceneryPropSpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import { propOrientation } from '@/presentation/environments/sceneryOrientation'
import { lampMirrorSegment, planPuddleReflections, type PuddleReflection, type ReflectionSource } from '@/presentation/puddleReflections'
import type { MaskPlan } from '@/presentation/wetRoadMask'
import { buildLampPosts, type LampPost } from './lampPostRenderer'

export type ReflectionTrack = Pick<Track, 'trees' | 'scenery' | 'environmentId' | 'cityscapeAppearance' | 'desertAppearance' | 'kidsRoomAppearance'>

function reflectionSources(track: ReflectionTrack, environment: TrackEnvironmentId): ReflectionSource[] {
  const result: ReflectionSource[] = track.trees.map(tree => ({
    x: tree.x, y: tree.y, kind: raceTreeSpriteKind(tree),
    size: TREE_SIZE * sceneryScale(tree), rotation: sceneryRotation(tree),
  }))
  const art = getTrackEnvironment(environment).scenery
  for (const prop of track.scenery ?? []) {
    const definition = art[prop.kind]
    if (!definition) continue
    const kind = sceneryPropSpriteKind(prop)
    const { rotation, mirrored } = propOrientation(prop)
    result.push({ x: prop.x, y: prop.y, kind, size: definition.radius * 2 * sceneryScale(prop), rotation, mirrored })
  }
  return result
}

const HALF = .5
function paintZone(context: CanvasRenderingContext2D, item: ZoneItem, night: boolean): void {
  const stamp = createZoneStamp(item, night, 0)
  const width = item.size * ZONE_STAMP_SCALE
  context.rotate(zoneSpriteRotation(item))
  context.drawImage(stamp, -width * HALF, -width * HALF, width, width)
}

function paintReflection(context: CanvasRenderingContext2D, reflection: PuddleReflection, night: boolean): void {
  const { source, center, matrix } = reflection
  context.save()
  context.translate(center.x, center.y)
  context.transform(...matrix, 0, 0)
  if ('feature' in source) paintZone(context, source, night)
  else paintAuthored(context, source, night)
  context.restore()
}

function paintAuthored(context: CanvasRenderingContext2D, source: ReflectionSource, night: boolean): void {
  const atlas = getSceneryAtlas(source.kind, night)
  if (!atlas) return // The existing pre-artwork presentation fallback has no bitmap to mirror.
  const index = atlas.kinds.indexOf(source.kind)
  if (index < 0) throw new Error(`Missing puddle reflection atlas frame: ${source.kind}`)
  const cell = SCENERY_SPRITE_SIZE
  context.rotate(source.rotation)
  if (source.mirrored) context.scale(-1, 1)
  context.drawImage(atlas.source, (index % atlas.columns) * cell, Math.floor(index / atlas.columns) * cell,
    cell, cell, -source.size / 2, -source.size / 2, source.size, source.size)
}

function paintLampMirror(context: CanvasRenderingContext2D, lamp: LampPost, night: boolean): void {
  const segment = lampMirrorSegment(lamp.position, lamp.roadAnchor, lamp.height)
  context.save()
  context.lineCap = 'round'
  context.strokeStyle = night ? '#9ca8b4' : '#677985'
  context.lineWidth = 3.4
  context.beginPath()
  context.moveTo(segment.base.x, segment.base.y)
  context.lineTo(segment.tip.x, segment.tip.y)
  context.stroke()
  context.fillStyle = night ? '#ffe4a3' : '#d8dde0'
  context.beginPath()
  context.arc(segment.tip.x, segment.tip.y, 4, 0, Math.PI * 2)
  context.fill()
  context.restore()
}

// Sample the same side, taper, position and color as the road baker.
function walkLights(geometry: TrackGeometry, track: ReflectionTrack, environment: TrackEnvironmentId): readonly WalkLight[] {
  if (environment !== 'desert' && environment !== 'cityscape') return []
  const zones = roadsideZones(environment, activeSceneryZones(track))
  const walks = citySidewalks(zones, geometry.path)
  return walks?.lights(buildRoadRibbonQuads(geometry.path, geometry.ribbon)) ?? []
}

function roomMirror(geometry: TrackGeometry, track: ReflectionTrack, environment: TrackEnvironmentId, night: boolean) {
  if (environment !== 'kids-room') return
  const zones = roadsideZones(environment, activeSceneryZones(track))
  return roomRoadside(zones, night, geometry.path)?.reflections(buildRoadRibbonQuads(geometry.path, geometry.ribbon))
}

const STREAK = { length: 38, width: 13, shoulder: .38 }

function paintWalkLight(context: CanvasRenderingContext2D, { at, angle, color }: WalkLight): void {
  context.save()
  context.translate(at.x, at.y)
  context.rotate(angle)
  context.scale(STREAK.length, STREAK.width)
  const streak = context.createRadialGradient(0, 0, 0, 0, 0, 1)
  streak.addColorStop(0, color)
  streak.addColorStop(STREAK.shoulder, `${color}99`)
  streak.addColorStop(1, `${color}00`)
  context.globalCompositeOperation = 'lighter'
  context.fillStyle = streak
  const diameter = 2
  context.fillRect(-1, -1, diameter, diameter)
  context.restore()
}

function sceneReflections(
  geometry: TrackGeometry, track: ReflectionTrack, environment: TrackEnvironmentId, zoneItems: readonly ZoneItem[] = [],
) {
  const authored = reflectionSources(track, environment)
  const sources = authored.length ? [...zoneItems, ...authored] : zoneItems
  const arms = geometry.path.splits
  const ribbon = arms?.length ? geometry.ribbon.concat(...arms.map(arm => buildRoadRibbon(arm.path))) : geometry.ribbon
  return planPuddleReflections(ribbon, sources)
}

/** One static, low-resolution atlas of actual reflected scenery artwork.
 * The wet-road shader performs clipping, ripple distortion and blending. */
export function createPuddleReflectionTexture(scene: { textures: Pick<Phaser.Textures.TextureManager, 'createCanvas'> }, key: string, plan: MaskPlan,
  { geometry, track, environment, night, maxSize, zoneItems }: {
    geometry: TrackGeometry
    zoneItems?: readonly ZoneItem[] | undefined
    track: ReflectionTrack
    environment: TrackEnvironmentId
    night: boolean
    maxSize: number
  }): string | undefined {
  const reflections = sceneReflections(geometry, track, environment, zoneItems)
  const lamps = buildLampPosts(geometry).filter(lamp => !lamp.bridge)
  const lights = night ? walkLights(geometry, track, environment) : []
  const room = roomMirror(geometry, track, environment, night)
  if (!reflections.length && !lamps.length && !lights.length && !room) return undefined
  const scale = Math.min(1, maxSize / Math.max(plan.width, plan.height))
  const width = Math.max(1, Math.floor(plan.width * scale))
  const height = Math.max(1, Math.floor(plan.height * scale))
  const texture = scene.textures.createCanvas(key, width, height)
  if (!texture) throw new Error('Could not create puddle reflection texture')
  const context = texture.context
  const sx = width / plan.extent.x, sy = height / plan.extent.y
  context.setTransform(sx, 0, 0, sy, -plan.origin.x * sx, -plan.origin.y * sy)
  room?.(context)
  for (const reflection of reflections) paintReflection(context, reflection, night)
  for (const light of lights) paintWalkLight(context, light)
  for (const lamp of lamps) paintLampMirror(context, lamp, night)
  texture.refresh()
  return key
}
