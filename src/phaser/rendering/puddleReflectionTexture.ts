import type Phaser from 'phaser'
import type { Track } from '@/domain/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { sceneryRotation, sceneryScale, TREE_SIZE } from '@/domain/track/sceneryTransform'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { getTrackEnvironment } from '@/presentation/environments'
import { getSceneryAtlas, SCENERY_SPRITE_SIZE, raceTreeSpriteKind, sceneryPropSpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import { propOrientation } from '@/presentation/environments/sceneryOrientation'
import { lampMirrorSegment, planPuddleReflections, type PuddleReflection, type ReflectionSource } from '@/presentation/puddleReflections'
import type { MaskPlan } from '@/presentation/wetRoadMask'
import { buildLampPosts, type LampPost } from './lampPostRenderer'

type AuthoredScenery = Pick<Track, 'trees' | 'scenery'>

function reflectionSources(track: AuthoredScenery, environment: TrackEnvironmentId): ReflectionSource[] {
  const result: ReflectionSource[] = track.trees.map(tree => ({
    x: tree.x, y: tree.y, kind: raceTreeSpriteKind(tree),
    size: TREE_SIZE * sceneryScale(tree), rotation: sceneryRotation(tree),
  }))
  const art = getTrackEnvironment(environment).scenery
  for (const prop of track.scenery ?? []) {
    const definition = art[prop.kind]
    if (!definition) continue
    const kind = sceneryPropSpriteKind(prop)
    const { rotation, mirrored } = propOrientation(prop, kind)
    result.push({ x: prop.x, y: prop.y, kind, size: definition.radius * 2 * sceneryScale(prop), rotation, mirrored })
  }
  return result
}

function paintReflection(context: CanvasRenderingContext2D, reflection: PuddleReflection, night: boolean): void {
  const { source, center, matrix } = reflection
  const atlas = getSceneryAtlas(source.kind, night)
  if (!atlas) return // The existing pre-artwork presentation fallback has no bitmap to mirror.
  const index = atlas.kinds.indexOf(source.kind)
  if (index < 0) throw new Error(`Missing puddle reflection atlas frame: ${source.kind}`)
  const cell = SCENERY_SPRITE_SIZE
  context.save()
  context.translate(center.x, center.y)
  context.transform(...matrix, 0, 0)
  context.rotate(source.rotation)
  if (source.mirrored) context.scale(-1, 1)
  context.drawImage(atlas.source, (index % atlas.columns) * cell, Math.floor(index / atlas.columns) * cell,
    cell, cell, -source.size / 2, -source.size / 2, source.size, source.size)
  context.restore()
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

/** One static, low-resolution atlas of actual reflected scenery artwork.
 * The wet-road shader performs clipping, ripple distortion and blending. */
export function createPuddleReflectionTexture(scene: Phaser.Scene, key: string, plan: MaskPlan,
  { geometry, track, environment, night, maxSize }: {
    geometry: TrackGeometry
    track: AuthoredScenery
    environment: TrackEnvironmentId
    night: boolean
    maxSize: number
  }): string | undefined {
  const reflections = planPuddleReflections(geometry.ribbon, reflectionSources(track, environment))
  const lamps = buildLampPosts(geometry).filter(lamp => !lamp.bridge)
  if (!reflections.length && !lamps.length) return undefined
  const scale = Math.min(1, maxSize / Math.max(plan.width, plan.height))
  const width = Math.max(1, Math.floor(plan.width * scale))
  const height = Math.max(1, Math.floor(plan.height * scale))
  const texture = scene.textures.createCanvas(key, width, height)
  if (!texture) throw new Error('Could not create puddle reflection texture')
  const context = texture.context
  const sx = width / plan.extent.x, sy = height / plan.extent.y
  context.setTransform(sx, 0, 0, sy, -plan.origin.x * sx, -plan.origin.y * sy)
  for (const reflection of reflections) paintReflection(context, reflection, night)
  for (const lamp of lamps) paintLampMirror(context, lamp, night)
  texture.refresh()
  return key
}
