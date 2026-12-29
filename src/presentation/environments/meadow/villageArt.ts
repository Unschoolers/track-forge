import { TAU } from '@/domain/config'
import { SCENERY_VARIANTS } from '@/domain/track/sceneryTransform'
import { mixDistrictCell } from '../districtPaint'
import { createGroundTileRandom } from '../groundTexture'
import { propSpriteKind, treeSpriteKind } from '../sceneryBitmapArt'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from '../zoneArtMaterials'
import { meadowLight, plant } from './planting'

type Context = CanvasRenderingContext2D
const HALF = .5
const CROP = { radius: 34, scale: 100, seed: 0x8b722, fruit: 18, little: 2.2, range: 1.5, pip: .86 }
const VARIETIES = [
  { season: 'summer', color: '#e13a1f' }, { season: 'summer', color: '#f7c934' },
  { season: 'summer', color: '#bc1b35' }, { season: 'spring', color: '#ffd2be' },
] as const
const CANOPY = { shadow: { x: 8, y: 11, rx: 60, ry: 56 }, shade: .85, trunk: 9, bed: 63 }
const ROOFS = [
  { cell: 0, tree: 'summer', beds: true }, { cell: 6, tree: 'spring', beds: false },
  { cell: 3, tree: 'autumn', beds: false }, { cell: 1, tree: 'summer', beds: true },
] as const
const BEDS = { width: 11, start: -20, depth: 47, inset: 2, pitch: 8, size: 10, highlight: 1 }
export const COTTAGE_ROOF_WIDTH = 88
const HOME = { x: -COTTAGE_ROOF_WIDTH * HALF, y: -52, width: COTTAGE_ROOF_WIDTH, door: 32, gate: 49, approach: 73, halfPath: 6, side: 45, fade: .85 }
const LOT = { x: 0, y: 0, rx: 69, ry: 70, shade: .49 }
const EAVES = { x: 4, y: -2, rx: 54, ry: 54, shade: .96 }
const GARDEN = { seed: 0x7a7d, rear: -39, end: 28, gap: 16, spread: 6, size: 18, tree: 42, corner: 38 }
const RAIL = { start: 10, post: 3.3, pitch: 11, length: 34, width: 2, lamp: 3.8, glow: 2.4, halo: 11 }
const SIDES = [-1, 1]
const TIMBER = {
  day: { shadow: '#47342585', rail: '#f6e6bd', post: '#76543a', cap: '#fff6d6', lantern: '#b58e5d' },
  night: { shadow: '#121b26', rail: '#839291', post: '#263033', cap: '#bcc2b0', lantern: '#ffdc81' },
}

export function drawFruitTree(ctx: Context, variant: number, night: boolean): void {
  const random = createGroundTileRandom(variant, CROP.seed)
  const style = VARIETIES[variant] ?? VARIETIES[0]
  const ring = ctx.createRadialGradient(0, 0, CANOPY.trunk, 0, 0, CANOPY.bed)
  ring.addColorStop(0, night ? '#241d17' : '#5d4425')
  ring.addColorStop(1, '#51452300')
  fillArtEllipse(ctx, { x: 0, y: 0, rx: CANOPY.bed, ry: CANOPY.bed }, ring)
  softArtShadow(ctx, CANOPY.shadow, night, CANOPY.shade)
  plant(ctx, treeSpriteKind(style.season, SCENERY_VARIANTS[variant] ?? 1), night, [0, 0, CROP.scale])
  for (let i = 0; i < CROP.fruit; i++) {
    const angle = TAU * random()
    const reach = Math.sqrt(random()) * CROP.radius
    const x = Math.cos(angle) * reach, y = Math.sin(angle) * reach
    const radius = CROP.little + CROP.range * random()
    const fruit = { x, y, rx: radius, ry: radius }
    fillArtEllipse(ctx, { ...fruit, x: x + 1, y: y + 1 }, '#081c15ba')
    fillArtEllipse(ctx, fruit, reliefFill(ctx, fruit, { albedo: style.color, finish: 'leaf' }, night))
    fillArtEllipse(ctx, { x: x - 1, y: y - 1, rx: CROP.pip, ry: CROP.pip }, night ? '#9e9e76' : '#fffadd')
  }
}

function gate(ctx: Context, night: boolean): void {
  const { start, pitch, length, width, post, lamp, glow } = RAIL
  const timber = night ? TIMBER.night : TIMBER.day
  for (const sign of SIDES) {
    ctx.save()
    ctx.scale(sign, 1)
    ctx.fillStyle = timber.shadow
    ctx.fillRect(start, HOME.gate + width, length, width)
    ctx.fillStyle = timber.rail
    ctx.fillRect(start, HOME.gate, length, width)
    for (let x = start; x < start + length; x += pitch) {
      ctx.fillStyle = timber.post
      ctx.fillRect(x - post * HALF, HOME.gate - 1, post, post)
      ctx.fillStyle = timber.cap
      ctx.fillRect(x - 1, HOME.gate - 1, width, width)
    }
    const light = { x: start, y: HOME.gate }
    fillArtEllipse(ctx, { ...light, rx: lamp, ry: lamp }, '#382b20')
    fillArtEllipse(ctx, { ...light, rx: glow, ry: glow }, timber.lantern)
    if (night) meadowLight(ctx, start, HOME.gate, RAIL.halo, true)
    ctx.restore()
  }
}

function vegetables(ctx: Context, x: number, night: boolean): void {
  const { width, start, depth, pitch, inset, size, highlight } = BEDS
  const left = x - width * HALF
  ctx.fillStyle = flatArtColor('#543622', night)
  ctx.fillRect(left, start, width, depth)
  ctx.fillStyle = flatArtColor('#c69762', night)
  ctx.fillRect(left, start, highlight, depth)
  ctx.fillRect(left + width - highlight, start, highlight, depth)
  for (let y = start + inset; y < start + depth; y += pitch) {
    plant(ctx, propSpriteKind('grass-shrub', 1), night, [x, y, size])
  }
}

function garden(ctx: Context, variant: number, night: boolean): void {
  const random = createGroundTileRandom(variant, GARDEN.seed)
  const style = SCENERY_VARIANTS[variant] ?? 1
  const treeSide = variant % SIDES.length ? 1 : -1
  const plan = ROOFS[variant] ?? ROOFS[0]
  for (const sign of SIDES) {
    if (plan.beds && sign !== treeSide) {
      vegetables(ctx, sign * HOME.side, night)
      continue
    }
    for (let y = GARDEN.rear; y <= GARDEN.end; y += GARDEN.gap) {
      const x = sign * (HOME.side + (random() - HALF) * GARDEN.spread)
      const kind = sign === treeSide ? 'grass-shrub' : 'grass-wildflowers'
      plant(ctx, propSpriteKind(kind, style), night, [x, y, GARDEN.size + random() * GARDEN.spread])
    }
  }
  gate(ctx, night)
}

function gardenPath(ctx: Context, night: boolean): void {
  const { door, approach, halfPath } = HOME
  const trail = ctx.createLinearGradient(0, door, 0, approach)
  trail.addColorStop(0, night ? '#605948' : '#c39e72')
  trail.addColorStop(HOME.fade, night ? '#756557ad' : '#d3af78c7')
  trail.addColorStop(1, night ? '#63583f00' : '#d7bb8400')
  ctx.fillStyle = trail
  ctx.fillRect(-halfPath, door, halfPath + halfPath, approach - door)
  for (let y = door; y < HOME.gate; y += halfPath) {
    ctx.fillStyle = flatArtColor('#d3c09a', night)
    ctx.fillRect(1 - halfPath, y, halfPath + halfPath - RAIL.width, halfPath - 1)
  }
}

/** Farm gardens and a soft footpath replace the paved city lot. The roof
 * reuses the original keyed tiles, including the lit panes and dormers. */
export function drawCottage(ctx: Context, variant: number, finish: number, night: boolean): void {
  softArtShadow(ctx, LOT, night, LOT.shade)
  gardenPath(ctx, night)
  garden(ctx, variant, night)
  softArtShadow(ctx, EAVES, night, EAVES.shade)
  const roof = mixDistrictCell('old-town-block', (ROOFS[variant] ?? ROOFS[0]).cell, finish, night)
  ctx.drawImage(roof, HOME.x, HOME.y, HOME.width, HOME.width)
  const style = SCENERY_VARIANTS[variant] ?? 1
  const tree = treeSpriteKind((ROOFS[variant] ?? ROOFS[0]).tree, style)
  plant(ctx, tree, night, [(variant % SIDES.length ? 1 : -1) * GARDEN.corner, GARDEN.rear, GARDEN.tree])
}
