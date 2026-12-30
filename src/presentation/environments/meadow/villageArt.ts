import { DISTRICT_CELL } from '../districtCatalog'
import { drawHouseRoofs, WINGS } from '../cityscape/houseRoofs'
import { raisedCutout } from '../raisedCutout'
import { mixDistrictCell } from '../districtPaint'
import { createGroundTileRandom } from '../groundTexture'
import { fillArtEllipse, flatArtColor, softArtShadow } from '../zoneArtMaterials'
import { meadowLight, plant } from './planting'

type Context = CanvasRenderingContext2D
const HALF = .5
const ROOFS = [
  { cell: 0, tree: 'lime', beds: true }, { cell: 6, tree: 'silver', beds: false },
  { cell: 3, tree: 'gold', beds: false }, { cell: 1, tree: 'olive', beds: true },
  { cell: 4, tree: 'silver', beds: false }, { cell: 8, tree: 'olive', beds: true },
  { cell: 2, tree: 'lime', beds: true }, { cell: 10, tree: 'gold', beds: false },
] as const
const BEDS = { width: 11, start: -20, depth: 47, inset: 2, pitch: 8, size: 10, highlight: 1 }
export const COTTAGE_ROOF_WIDTH = 88
const HOME = { x: -COTTAGE_ROOF_WIDTH * HALF, y: -52, width: COTTAGE_ROOF_WIDTH, door: 32, gate: 49, approach: 73, halfPath: 6, side: 45, fade: .85 }
const LOT = { x: 0, y: 0, rx: 69, ry: 70, shade: .49 }
const EAVES = { rise: 9, treeRise: 7, x: 4, y: -2, rx: 54, ry: 54, shade: .96 }
const GARDEN = { seed: 0x7a7d, rear: -39, end: 28, gap: 16, spread: 6, size: 18, tree: 48, corner: 38 }
const RAIL = { start: 10, post: 3.3, pitch: 11, length: 34, width: 2, lamp: 3.8, glow: 2.4, halo: 11 }
const SIDES = [-1, 1]
const TIMBER = {
  day: { shadow: '#47342585', rail: '#f6e6bd', post: '#76543a', cap: '#fff6d6', lantern: '#b58e5d' },
  night: { shadow: '#121b26', rail: '#839291', post: '#263033', cap: '#bcc2b0', lantern: '#ffdc81' },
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
    plant(ctx, 'fern', night, { x, y, size })
  }
}

function garden(ctx: Context, variant: number, night: boolean): void {
  const random = createGroundTileRandom(variant, GARDEN.seed)
  const treeSide = variant % SIDES.length ? 1 : -1
  const plan = ROOFS[variant] ?? ROOFS[0]
  for (const sign of SIDES) {
    if (plan.beds && sign !== treeSide) {
      vegetables(ctx, sign * HOME.side, night)
      continue
    }
    for (let y = GARDEN.rear; y <= GARDEN.end; y += GARDEN.gap) {
      const x = sign * (HOME.side + (random() - HALF) * GARDEN.spread)
      const kind = sign === treeSide ? 'fern' : 'lupine'
      plant(ctx, kind, night, { x, y, size: GARDEN.size + random() * GARDEN.spread })
    }
  }
  // A front garden sits between the eaves and the gate. Leave the path open.
  for (const sign of SIDES) {
    plant(ctx, plan.beds ? 'daisy' : 'lupine', night, { x: sign * GARDEN.corner, y: HOME.door, size: GARDEN.size })
    plant(ctx, 'fern', night, { x: sign * GARDEN.gap, y: HOME.door + GARDEN.spread, size: GARDEN.size })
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
  for (let y = door; y < approach - halfPath; y += halfPath) {
    const x = (y - door) % (halfPath + halfPath) ? -1 : 1
    const slab = { x, y, rx: halfPath - 1, ry: halfPath * HALF - HALF }
    fillArtEllipse(ctx, { ...slab, y: y + 1 }, '#42312072')
    fillArtEllipse(ctx, slab, flatArtColor('#d3c09a', night))
  }
}

/** Farm gardens and a soft footpath replace the paved city lot. The roof
 * reuses the original keyed tiles, including the lit panes and dormers. */
export function drawCottage(ctx: Context, variant: number, finish: number, night: boolean, baseOnly = false): void {
  softArtShadow(ctx, LOT, night, LOT.shade)
  gardenPath(ctx, night)
  garden(ctx, variant, night)
  softArtShadow(ctx, EAVES, night, EAVES.shade)
  const { cell, tree } = ROOFS[variant] ?? ROOFS[0]
  const roof = mixDistrictCell('old-town-block', cell, finish, night)
  raisedCutout(ctx, EAVES.rise, night, () => ctx.drawImage(roof, HOME.x, HOME.y, HOME.width, HOME.width))
  if (!baseOnly) drawCottageTop(ctx, variant, finish, night)
  const x = (variant % SIDES.length ? 1 : -1) * GARDEN.corner
  raisedCutout(ctx, EAVES.treeRise, night, () => plant(ctx, tree, night, { x, y: GARDEN.rear, size: GARDEN.tree }))
}

export function cottageWings(variant: number) {
  const { cell } = ROOFS[variant] ?? ROOFS[0]
  const scale = HOME.width / DISTRICT_CELL
  return (WINGS[cell] ?? []).map(({ x, y, w, h }) => ({
    x: HOME.x + x * scale, y: HOME.y + y * scale, width: w * scale, height: h * scale,
  }))
}

export function drawCottageTop(ctx: Context, variant: number, finish: number, night: boolean): void {
  const { cell } = ROOFS[variant] ?? ROOFS[0]
  ctx.save()
  ctx.translate(HOME.x, HOME.y)
  ctx.scale(HOME.width / DISTRICT_CELL, HOME.width / DISTRICT_CELL)
  drawHouseRoofs(ctx, cell, finish, night)
  ctx.restore()
}
