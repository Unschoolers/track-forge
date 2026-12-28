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
const ATLAS_CELLS_PER_SIDE = 2
const HALVES_PER_WHOLE = 2
const DISPLAY_PADDING = 8
const DISPLAY = HALVES_PER_WHOLE * TURN_SIGN_HALF_SIZE + DISPLAY_PADDING
const MIN_SIGNS_PER_BATCH = 2
const MAX_SIGN_BATCHES = 128
const INK = '#192428'
const PLATE = {
  cornerRadius: 5,
  shadow: { offset: 2.6, color: '#121a1a4a' },
  backOffset: 1.2,
  rim: { width: 1.1, color: '#ffe68f' },
  enamelInset: 2.8,
}
const ENAMEL = {
  halfHeight: 18,
  middleStop: .55,
  day: { top: '#ffdf66', middle: '#ffbf27', bottom: '#eda51d' },
  night: { top: '#fff4ae', middle: '#ffcf57', bottom: '#ffba34' },
}
const ARROW_STROKE_WIDTH = 4.4
const ARROWS: Record<TurnSignKind, { route: string; head: string }> = {
  curve: { route: 'M-9 12 V6 Q-9 -8 5 -8 H6', head: 'M4 -14 L14 -8 L4 -2Z' },
  corner: { route: 'M-9 12 V-8 H6', head: 'M4 -14 L14 -8 L4 -2Z' },
  hairpin: { route: 'M-9 12 V-3 C-9 -15 8 -15 8 -3 V6', head: 'M2 4 L8 14 L14 4Z' },
  chicane: { route: 'M-10 13 V9 C-10 2 10 4 10 -5 Q10 -9 5 -9 H-4', head: 'M-3 -15 L-13 -9 L-3 -3Z' },
}

function plate(ctx: CanvasRenderingContext2D, offset: number, inset: number, fill: string | CanvasGradient) {
  const halfSize = TURN_SIGN_HALF_SIZE - inset
  const size = HALVES_PER_WHOLE * halfSize
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.roundRect(-halfSize, offset - halfSize, size, size, PLATE.cornerRadius - inset)
  ctx.fill()
}

function paintSign(ctx: CanvasRenderingContext2D, kind: TurnSignKind, night: boolean) {
  const colors = night ? ENAMEL.night : ENAMEL.day
  const enamel = ctx.createLinearGradient(0, -ENAMEL.halfHeight, 0, ENAMEL.halfHeight)
  enamel.addColorStop(0, colors.top)
  enamel.addColorStop(ENAMEL.middleStop, colors.middle)
  enamel.addColorStop(1, colors.bottom)
  plate(ctx, PLATE.shadow.offset, 0, PLATE.shadow.color)
  plate(ctx, PLATE.backOffset, 0, INK)
  plate(ctx, 0, 0, PLATE.rim.color)
  plate(ctx, 0, PLATE.rim.width, INK)
  plate(ctx, 0, PLATE.enamelInset, enamel)
  ctx.lineWidth = ARROW_STROKE_WIDTH
  ctx.lineJoin = 'round'
  ctx.strokeStyle = INK
  ctx.stroke(new Path2D(ARROWS[kind].route))
  ctx.fillStyle = INK
  ctx.fill(new Path2D(ARROWS[kind].head))
}

/** Four padded signs on one sheet. Mirror the finished glyphs for left bends. */
function prepareSigns(scene: Phaser.Scene, night: boolean) {
  const sheetSize = CELL * ATLAS_CELLS_PER_SIDE
  const cellCenter = CELL / HALVES_PER_WHOLE
  const sheet = scene.textures.createCanvas(SIGN_KEY, sheetSize, sheetSize)
  if (!sheet) throw new Error('Could not create race turn sign atlas')
  scene.events.once('shutdown', () => scene.textures.remove(SIGN_KEY))
  const ctx = sheet.getContext()
  const kinds: readonly TurnSignKind[] = ['curve', 'corner', 'hairpin', 'chicane']
  for (const [i, kind] of kinds.entries()) {
    const x = i % ATLAS_CELLS_PER_SIDE * CELL, y = Math.floor(i / ATLAS_CELLS_PER_SIDE) * CELL
    ctx.save()
    ctx.translate(x + cellCenter, y + cellCenter)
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
  const batchSize = Math.max(MIN_SIGNS_PER_BATCH, Math.ceil(signs.length / MAX_SIGN_BATCHES))
  return chunkSpatialItems(signs, sign => [sign.position], batchSize, TURN_SIGN_RADIUS).map(batch => {
    const graphics = batchVisibility(batch.items.map(sign => signImage(scene, sign)))
    return { graphics, bounds: batch.bounds }
  })
}
