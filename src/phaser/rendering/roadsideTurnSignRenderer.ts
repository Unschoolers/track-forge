import type Phaser from 'phaser'
import type { Track, Vector2 } from '@/domain/model'
import { scenerySquareContains, TREE_SIZE } from '@/domain/track/sceneryTransform'
import { buildRoadsideTurnSigns, TURN_SIGN_HALF_SIZE, TURN_SIGN_RADIUS, type RoadsideTurnSign, type TurnSignKind } from '@/domain/track/roadsideTurnSigns'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { getTrackEnvironment } from '@/presentation/environments'
import { buildLampPosts } from './lampPostRenderer'
import { filterStaticWorldTexture } from './staticWorldFiltering'
import { batchVisibility, chunkSpatialItems, type StaticWorldBatch } from './raceTerrainChunks'
import { WORLD_RENDER_DEPTH } from './renderLayers'

const SIGN_KEY = 'race-turn-signs'
const CELL = 128
const DISPLAY = 2 * TURN_SIGN_HALF_SIZE + 8
const INK = '#192428'
const ARROWS: Record<TurnSignKind, { route: string; head: string }> = {
  curve: { route: 'M-9 12 V6 Q-9 -8 5 -8 H6', head: 'M4 -14 L14 -8 L4 -2Z' },
  corner: { route: 'M-9 12 V-8 H6', head: 'M4 -14 L14 -8 L4 -2Z' },
  hairpin: { route: 'M-9 12 V-3 C-9 -15 8 -15 8 -3 V6', head: 'M2 4 L8 14 L14 4Z' },
  chicane: { route: 'M-10 13 V9 C-10 2 10 4 10 -5 Q10 -9 5 -9 H-4', head: 'M-3 -15 L-13 -9 L-3 -3Z' },
}

function plate(ctx: CanvasRenderingContext2D, offset: number, inset: number, fill: string | CanvasGradient) {
  const r = TURN_SIGN_HALF_SIZE - inset
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.roundRect(-r, offset - r, 2 * r, 2 * r, 5 - inset)
  ctx.fill()
}

function paintSign(ctx: CanvasRenderingContext2D, kind: TurnSignKind, night: boolean) {
  const enamel = ctx.createLinearGradient(0, -18, 0, 18)
  enamel.addColorStop(0, night ? '#fff4ae' : '#ffdf66')
  enamel.addColorStop(.55, night ? '#ffcf57' : '#ffbf27')
  enamel.addColorStop(1, night ? '#ffba34' : '#eda51d')
  plate(ctx, 2.6, 0, '#121a1a4a')
  plate(ctx, 1.2, 0, INK)
  plate(ctx, 0, 0, '#ffe68f')
  plate(ctx, 0, 1.1, INK)
  plate(ctx, 0, 2.8, enamel)
  ctx.lineWidth = 4.4
  ctx.lineJoin = 'round'
  ctx.strokeStyle = INK
  ctx.stroke(new Path2D(ARROWS[kind].route))
  ctx.fillStyle = INK
  ctx.fill(new Path2D(ARROWS[kind].head))
}

/** Four padded signs on one sheet. Mirror the finished glyphs for left bends. */
function prepareSigns(scene: Phaser.Scene, night: boolean) {
  const sheet = scene.textures.createCanvas(SIGN_KEY, CELL * 2, CELL * 2)
  if (!sheet) throw new Error('Could not create race turn sign atlas')
  scene.events.once('shutdown', () => scene.textures.remove(SIGN_KEY))
  const ctx = sheet.getContext()
  const kinds: readonly TurnSignKind[] = ['curve', 'corner', 'hairpin', 'chicane']
  for (const [i, kind] of kinds.entries()) {
    const x = i % 2 * CELL, y = Math.floor(i / 2) * CELL
    ctx.save()
    ctx.translate(x + CELL / 2, y + CELL / 2)
    ctx.scale(CELL / DISPLAY, CELL / DISPLAY)
    paintSign(ctx, kind, night)
    ctx.restore()
    if (!sheet.add(kind, 0, x, y, CELL, CELL)) throw new Error(`Could not register turn sign ${kind}`)
  }
  sheet.refresh()
  filterStaticWorldTexture(sheet)
}

function signImage(scene: Phaser.Scene, { position, tangent, kind, direction }: RoadsideTurnSign) {
  return scene.add.image(position.x, position.y, SIGN_KEY, kind)
    .setDisplaySize(DISPLAY, DISPLAY).setDepth(WORLD_RENDER_DEPTH.environmentScenery)
    .setRotation(Math.atan2(tangent.x, -tangent.y)).setFlipX(direction === 'left')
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

export function createRoadsideTurnSignBatches(
  scene: Phaser.Scene, track: Track, geometry: TrackGeometry, reversed: boolean, night: boolean,
): StaticWorldBatch[] {
  const signs = buildRoadsideTurnSigns(geometry.path, reversed, obstructionTest(track, geometry))
  if (!signs.length) return []
  prepareSigns(scene, night)
  const batchSize = Math.max(2, Math.ceil(signs.length / 128))
  return chunkSpatialItems(signs, sign => [sign.position], batchSize, TURN_SIGN_RADIUS).map(batch => {
    const graphics = batchVisibility(batch.items.map(sign => signImage(scene, sign)))
    return { graphics, bounds: batch.bounds }
  })
}
