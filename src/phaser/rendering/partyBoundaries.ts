import type Phaser from 'phaser'
import type { ArenaBounds, PartyLayout } from '@/domain/party/arena'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import { WORLD_RENDER_DEPTH } from './renderLayers'

const ATLAS = { length: 256, depth: 28, density: 2, inset: 7, stride: ZONE_CELL_SIZE, nightOpacity: .65 }
const PAIR = 2
const HALF = .5
const STEP = ZONE_CELL_SIZE * PAIR
const QUARTER_TURN = Math.PI * HALF
const FOLIAGE = { shift: 7, spread: 19, margin: 6, near: 18, far: 8, offset: 2, reach: 4 }
const STONE = { rise: 7, range: 4, minimum: 10, bevel: 3, shift: 5, spread: 22, margin: 4 }
const STUDS = { left: 8, right: 23 }
type Ink = CanvasRenderingContext2D
type Strip = Phaser.GameObjects.Image

function block(ctx: Ink, color: string, { x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  ctx.fillStyle = color
  ctx.fillRect(x, y, w, h)
}

function dot(ctx: Ink, color: string, { x, y, r }: { x: number; y: number; r: number }) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI + Math.PI)
  ctx.fill()
}

// All motifs are drawn along a strip in local coordinates, once per arena.
function timber(ctx: Ink, index: number) {
  block(ctx, '#432e22', { x: 0, y: 11, w: ATLAS.stride, h: 6 })
  block(ctx, '#aa7953', { x: 0, y: 11, w: ATLAS.stride, h: 4 })
  block(ctx, '#d3ad7a', { x: 0, y: 11, w: ATLAS.stride, h: 1 })
  block(ctx, '#593b29', { x: 1, y: 9, w: 9, h: 11 })
  block(ctx, '#c59969', { x: 1, y: 8, w: 8, h: 8 })
  block(ctx, '#8a6244', { x: 2, y: 9, w: 6, h: 6 })
  dot(ctx, '#342d25', { x: 5, y: 12, r: 1 })
  const x = index * FOLIAGE.shift % FOLIAGE.spread + FOLIAGE.margin
  const y = index % PAIR ? FOLIAGE.near : FOLIAGE.far
  dot(ctx, '#23391d99', { x: x + 1, y: y + FOLIAGE.offset, r: 6 })
  dot(ctx, '#476327', { x, y, r: 5 })
  dot(ctx, '#6d8b34', { x: x + FOLIAGE.reach, y: y - 1, r: 4 })
  dot(ctx, '#92a943', { x: x - FOLIAGE.offset, y: y - FOLIAGE.offset, r: 3 })
}

function sandstone(ctx: Ink, index: number) {
  const height = index * STONE.rise % STONE.range + STONE.minimum
  block(ctx, '#6a392b', { x: 0, y: 10, w: ATLAS.stride, h: 10 })
  block(ctx, '#ad6540', { x: 1, y: 7, w: 30, h: height })
  block(ctx, '#ce8a56', { x: 3, y: 7, w: 28, h: height - STONE.bevel })
  block(ctx, '#eeb278', { x: 4, y: 7, w: 25, h: 2 })
  const x = index * STONE.shift % STONE.spread + STONE.margin
  dot(ctx, '#935137', { x, y: 19, r: 4 })
  dot(ctx, '#da9769', { x: x - 1, y: 17, r: 3 })
  dot(ctx, '#ce8954', { x: x + STONE.shift, y: 21, r: 2 })
}

function concrete(ctx: Ink, index: number) {
  block(ctx, '#383c42', { x: 0, y: 7, w: ATLAS.stride, h: 14 })
  block(ctx, '#787b7e', { x: 1, y: 7, w: 31, h: 11 })
  block(ctx, '#b8b6ad', { x: 1, y: 9, w: 31, h: 6 })
  block(ctx, '#d9d6cb', { x: 1, y: 8, w: 31, h: 1 })
  block(ctx, '#4b5055', { x: 5, y: 15, w: 6, h: 3 })
  block(ctx, '#4b5055', { x: 21, y: 15, w: 6, h: 3 })
  if (index % PAIR === 0) block(ctx, '#b44838', { x: 2, y: 9, w: 4, h: 6 })
}

const BRICKS = ['#ac4a46', '#4889ad', '#4d9b76', '#bf7841'] as const
function bricks(ctx: Ink, index: number) {
  const color = BRICKS[index % BRICKS.length] ?? BRICKS[0]
  block(ctx, '#3d3045', { x: 0, y: 7, w: ATLAS.stride, h: 16 })
  block(ctx, color, { x: 0, y: 6, w: 31, h: 14 })
  block(ctx, '#ffffff60', { x: 0, y: 6, w: 31, h: 1 })
  for (const x of [STUDS.left, STUDS.right]) {
    dot(ctx, '#15132c69', { x, y: 14, r: 5 })
    dot(ctx, '#ffffff7a', { x, y: 12, r: 5 })
    dot(ctx, color, { x, y: 13, r: 4 })
  }
}

const MOTIFS = { grass: timber, cityscape: concrete, desert: sandstone, 'kids-room': bricks }

function boundaryAtlas(scene: Phaser.Scene, environment: TrackEnvironmentId, night: boolean) {
  const { length, depth, density, stride } = ATLAS
  const atlas = scene.textures.createCanvas('party-boundaries', length * density, depth * density)
  if (!atlas) throw new Error('Cannot allocate Party scenery')
  const ctx = atlas.getContext()
  ctx.save()
  ctx.scale(density, density)
  ctx.globalAlpha = night ? ATLAS.nightOpacity : 1
  for (let x = 0; x < length; x += stride) {
    block(ctx, '#1614194d', { x: 0, y: 10, w: stride, h: 12 })
    MOTIFS[environment](ctx, x / stride)
    ctx.translate(stride, 0)
  }
  ctx.restore()
  for (let span = STEP; span <= length; span += STEP) atlas.add(String(span), 0, 0, 0, span * density, depth * density)
  atlas.refresh()
  return atlas
}

/** Each edge is a multiple of two zone cells. Keep props on the solid side, under canopies. */
export function partyBoundaries(scene: Phaser.Scene, layout: PartyLayout, environment: TrackEnvironmentId, night: boolean) {
  const atlas = boundaryAtlas(scene, environment, night)
  const images: Strip[] = []
  function edge(x: number, y: number, length: number, vertical: boolean) {
    for (let offset = 0; offset < length; offset += ATLAS.length) {
      const span = Math.min(ATLAS.length, length - offset)
      const strip = scene.add.image(x + (vertical ? 0 : offset), y + (vertical ? offset : 0), atlas.key, String(span))
      strip.setOrigin(0, HALF).setScale(1 / ATLAS.density).setDepth(WORLD_RENDER_DEPTH.structureUnderlay)
      if (vertical) strip.setRotation(QUARTER_TURN)
      images.push(strip)
    }
  }
  function perimeter({ left, top, right, bottom }: ArenaBounds, inset: number) {
    edge(left, top + inset, right - left, false)
    edge(left, bottom - inset, right - left, false)
    edge(left + inset, top, bottom - top, true)
    edge(right - inset, top, bottom - top, true)
  }
  perimeter(layout.bounds, -ATLAS.inset)
  for (const island of layout.islands) perimeter(island, ATLAS.inset)
  return () => {
    for (const image of images) image.destroy()
    scene.textures.remove(atlas.key)
  }
}
