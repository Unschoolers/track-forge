import type Phaser from 'phaser'
import type { Track, Vector2 } from '@/domain/model'
import { scenerySquareContains, TREE_SIZE } from '@/domain/track/sceneryTransform'
import { buildRoadsideTurnSigns, TURN_SIGN_HALF_SIZE, TURN_SIGN_RADIUS, type RoadsideTurnSign, type TurnSignKind } from '@/domain/track/roadsideTurnSigns'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { getTrackEnvironment } from '@/presentation/environments'
import { buildLampPosts } from './lampPostRenderer'
import { chunkSpatialItems } from './raceTerrainChunks'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import type { WorldBounds } from '@/presentation/environments/groundTexture'

const ARROW_PATHS: Record<TurnSignKind, readonly Vector2[]> = {
  curve: [{ x: -10, y: 13 }, { x: -10, y: 3 }, { x: -6, y: -5 }, { x: 1, y: -10 }, { x: 12, y: -10 }],
  corner: [{ x: -10, y: 13 }, { x: -10, y: -10 }, { x: 12, y: -10 }],
  hairpin: [{ x: -10, y: 13 }, { x: -10, y: -4 }, { x: -7, y: -11 }, { x: 0, y: -14 }, { x: 7, y: -11 }, { x: 10, y: -4 }, { x: 10, y: 13 }],
  chicane: [{ x: -11, y: 13 }, { x: -11, y: 5 }, { x: 10, y: -3 }, { x: 10, y: -9 }, { x: -7, y: -9 }],
}

function signPoint(sign: RoadsideTurnSign, point: Vector2): Vector2 {
  const { position, tangent } = sign
  return { x: position.x - tangent.y * point.x - tangent.x * point.y, y: position.y + tangent.x * point.x - tangent.y * point.y }
}

function board(graphics: Phaser.GameObjects.Graphics, sign: RoadsideTurnSign, size: number, color: number, offset = 0): void {
  const corners = [
    { x: -size, y: -size }, { x: size, y: -size },
    { x: size, y: size }, { x: -size, y: size },
  ].map(point => signPoint(sign, { x: point.x + offset, y: point.y + offset }))
  const [first, ...remaining] = corners
  if (!first) throw new Error('Missing turn sign board corner.')
  graphics.fillStyle(color, 1)
  graphics.beginPath()
  graphics.moveTo(first.x, first.y)
  for (const point of remaining) graphics.lineTo(point.x, point.y)
  graphics.closePath()
  graphics.fillPath()
}

/** Static, direction-aligned artwork; never reads the camera or car state. */
export function paintRoadsideTurnSign(graphics: Phaser.GameObjects.Graphics, sign: RoadsideTurnSign, night: boolean): void {
  board(graphics, sign, TURN_SIGN_HALF_SIZE, 0x202923, 2)
  board(graphics, sign, TURN_SIGN_HALF_SIZE, 0x24241d)
  board(graphics, sign, TURN_SIGN_HALF_SIZE - 2, night ? 0xffd66a : 0xf7ce48)
  const mirror = sign.direction === 'right' ? 1 : -1
  const points = ARROW_PATHS[sign.kind].map(point => ({ x: point.x * mirror, y: point.y }))
  graphics.lineStyle(4, 0x27271e, 1)
  let previous: Vector2 | undefined
  for (const point of points) {
    if (previous) {
      const a = signPoint(sign, previous), b = signPoint(sign, point)
      graphics.lineBetween(a.x, a.y, b.x, b.y)
    }
    previous = point
  }
  const tip = points.at(-1), tail = points.at(-2)
  if (!tip || !tail) throw new Error('Missing turn sign arrow endpoints.')
  const length = Math.hypot(tip.x - tail.x, tip.y - tail.y)
  const dx = (tip.x - tail.x) / length, dy = (tip.y - tail.y) / length
  const a = signPoint(sign, tip)
  const b = signPoint(sign, { x: tip.x - dx * 9 - dy * 6, y: tip.y - dy * 9 + dx * 6 })
  const c = signPoint(sign, { x: tip.x - dx * 9 + dy * 6, y: tip.y - dy * 9 - dx * 6 })
  graphics.fillStyle(0x27271e, 1)
  graphics.fillTriangle(a.x, a.y, b.x, b.y, c.x, c.y)
}

function obstructionTest(track: Track, geometry: TrackGeometry): (position: Vector2) => boolean {
  const art = getTrackEnvironment(track.environmentId).scenery
  const lamps = buildLampPosts(geometry)
  return position =>
    track.trees.some(tree => scenerySquareContains(TREE_SIZE / 2, tree, position.x - tree.x, position.y - tree.y, TURN_SIGN_RADIUS)) ||
    (track.scenery ?? []).some(prop => {
      const radius = art[prop.kind]?.radius
      return radius !== undefined && scenerySquareContains(radius, prop, position.x - prop.x, position.y - prop.y, TURN_SIGN_RADIUS)
    }) ||
    lamps.some(lamp => Math.hypot(lamp.position.x - position.x, lamp.position.y - position.y) < TURN_SIGN_RADIUS + 10)
}

export interface TurnSignBatch {
  readonly graphics: Phaser.GameObjects.Graphics
  readonly bounds: WorldBounds
}

export function createRoadsideTurnSignBatches(
  scene: Phaser.Scene, track: Track, geometry: TrackGeometry, reversed: boolean, night: boolean,
): TurnSignBatch[] {
  const signs = buildRoadsideTurnSigns(geometry.path, reversed, obstructionTest(track, geometry))
  // Preserve sign order while limiting how much distant vector artwork is replayed.
  const batchSize = Math.max(2, Math.ceil(signs.length / 128))
  return chunkSpatialItems(signs, sign => [sign.position], batchSize, TURN_SIGN_RADIUS).map(batch => {
    const graphics = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.environmentScenery)
    for (const sign of batch.items) paintRoadsideTurnSign(graphics, sign, night)
    return { graphics, bounds: batch.bounds }
  })
}
