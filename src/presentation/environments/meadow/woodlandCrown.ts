import { WORLD_LIGHTING } from '@/phaser/rendering/lighting'
import { raisedCutout } from '../raisedCutout'
import { SCENERY_SPRITE_SIZE, WOODLAND_ATLAS, woodlandSheet } from '../sceneryBitmapArt'
import { softArtShadow } from '../zoneArtMaterials'
import type { PlantingProfile } from '../zonePlantingProfiles'
import { meadowLight } from './planting'

type Context = CanvasRenderingContext2D
export type CrownSpecies = 'pine' | 'birch' | 'tree' | 'shrub'
interface Bough {
  readonly x: number
  readonly y: number
  readonly size: number
  readonly angle: number
}
const ROW = { needle: 0, leaf: 1, floor: 3, deadwood: 2, lupines: 3 }
const HALF = .5
const BANK = { x: 1, y: 2, rx: 71, ry: 70, opacity: .97 }
const CANOPY = { edge: -75, span: 150, reach: 57 }
const SEEDLINGS = [
  { x: -30, y: 27, size: 45, angle: -.51 },
  { x: 32, y: -19, size: 53, angle: .23 },
  { x: 17, y: 31, size: 36, angle: -.28 },
  { x: -33, y: -15, size: 43, angle: .7 },
] as const
const OAK = [
  { x: 21, y: 19, size: 65, angle: .32 },
  { x: -24, y: 9, size: 59, angle: -.37 },
  { x: 11, y: -22, size: 62, angle: .12 },
  { x: -10, y: -9, size: 72, angle: -.17 },
] as const
const BIRCH = { x: -8, y: -6, size: 91, angle: .1 }
const FIR = [
  { x: 0, y: 0, size: 106, angle: 0 },
  { x: -3, y: -4, size: 80, angle: .39 },
  { x: -6, y: -7, size: 52, angle: -.23 },
] as const
const GLINTS = [
  [{ x: -38, y: 24, halo: 12 }, { x: -29, y: 34, halo: 5 }],
  [{ x: 33, y: -28, halo: 7 }],
  [],
  [{ x: 16, y: 41, halo: 10 }, { x: 27, y: 37, halo: 5 }],
] as const
const LIFT = { low: 3, upper: 6, pine: 8 }
const PALETTE = {
  day: ['#062d3c82', '#052432a8', '#021726eb'],
  night: ['#0a365477', '#041931c4', '#030e21eb'],
}
const TIPS = { day: ['#14646525', '#00334461', '#012133ab'], night: ['#3e8ec145', '#0d4a7499', '#041530cf'] }

/** Union of the crown and floor cells used across all variants and zones. */
export function crownCells(species: CrownSpecies) {
  const cell = (row: number, column: number) => ({
    atlas: WOODLAND_ATLAS, x: column * SCENERY_SPRITE_SIZE, y: row * SCENERY_SPRITE_SIZE,
  })
  const canopy = species === 'pine' ? ROW.needle : ROW.leaf
  const cells = Array.from({ length: WOODLAND_ATLAS.columns }, (_, column) => cell(canopy, column))
  if (species === 'birch') cells.push(cell(ROW.floor, 1), cell(ROW.floor, ROW.lupines))
  cells.push(cell(ROW.floor, 0), cell(ROW.floor, ROW.deadwood))
  return cells
}

function bough(ctx: Context, row: number, cell: number, { x, y, size, angle }: Bough): void {
  const px = SCENERY_SPRITE_SIZE
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  ctx.drawImage(woodlandSheet(), cell * px, row * px, px, px, -size * HALF, -size * HALF, size, size)
  ctx.restore()
}

function grade(ctx: Context, palette: readonly string[], turn: number): void {
  // Rotate branches independently of the sunlight and cover the entire stamp.
  ctx.save()
  ctx.rotate(-turn)
  const { edge, span, reach } = CANOPY
  const sun = WORLD_LIGHTING.sunShadowDirection
  const dx = sun.x * reach, dy = sun.y * reach
  const gradient = ctx.createLinearGradient(-dx, -dy, dx, dy)
  for (const [i, color] of palette.entries()) gradient.addColorStop(i * HALF, color)
  ctx.globalCompositeOperation = 'source-atop'
  ctx.fillStyle = gradient
  ctx.fillRect(edge, edge, span, span)
  ctx.restore()
}

function lowerBranches(ctx: Context, species: CrownSpecies, variant: number, night: boolean): void {
  const seedling = SEEDLINGS[variant] ?? SEEDLINGS[0]
  const opposite = SEEDLINGS[(variant + 1) % SEEDLINGS.length] ?? SEEDLINGS[1]
  bough(ctx, ROW.floor, 0, seedling)
  bough(ctx, ROW.floor, variant === 1 ? ROW.deadwood : 0, opposite)
  if (species === 'pine') raisedCutout(ctx, LIFT.pine, night, () => bough(ctx, ROW.needle, variant, FIR[0]))
  else spreadBranches(ctx, variant, night)
}

function spreadBranches(ctx: Context, variant: number, night: boolean): void {
  raisedCutout(ctx, LIFT.pine, night, () => {
    bough(ctx, ROW.leaf, variant, OAK[0])
    bough(ctx, ROW.leaf, (variant + 1) % WOODLAND_ATLAS.columns, OAK[1])
  })
}

function upperBranches(ctx: Context, species: CrownSpecies, variant: number, night: boolean): void {
  if (species === 'pine') {
    raisedCutout(ctx, LIFT.upper, night, () => bough(ctx, ROW.needle, variant, FIR[1]))
    raisedCutout(ctx, LIFT.low, night, () => bough(ctx, ROW.needle, variant, FIR[2]))
    return
  }
  if (species === 'birch') {
    raisedCutout(ctx, LIFT.upper, night, () => bough(ctx, ROW.leaf, variant, BIRCH))
    return
  }
  const row = species === 'shrub' ? ROW.floor : ROW.leaf
  const cell = species === 'shrub' ? 0 : variant
  raisedCutout(ctx, LIFT.upper, night, () => bough(ctx, row, cell, OAK[2]))
  raisedCutout(ctx, LIFT.low, night, () => bough(ctx, row, cell, OAK[3]))
}

/** Build a single overhead stamp from the zone-only, normal-lit sheet.
 * The dark lower tier is visible through gaps in the smaller upper crown. */
export function drawDarkCrown(ctx: Context, species: CrownSpecies, variant: number, night: boolean, turn: number): void {
  if (!Number.isInteger(variant) || variant < 0 || variant >= WOODLAND_ATLAS.columns) throw new Error('Unknown woodland variant')
  drawForestFloor(ctx, species, variant, night, turn)
  drawCrownTips(ctx, species, variant, night, turn)
}

export function drawCrownTips(ctx: Context, species: CrownSpecies, variant: number, night: boolean, turn: number): void {
  upperBranches(ctx, species, variant, night)
  grade(ctx, TIPS[night ? 'night' : 'day'], turn)
  if (night && species !== 'shrub') {
    for (const { x, y, halo } of GLINTS[variant] ?? []) meadowLight(ctx, x, y, halo, false)
  }
}

export function drawForestFloor(ctx: Context, species: CrownSpecies, variant: number, night: boolean, turn: number): void {
  softArtShadow(ctx, BANK, night, BANK.opacity)
  ctx.rotate(turn)
  lowerBranches(ctx, species, variant, night)
  grade(ctx, PALETTE[night ? 'night' : 'day'], turn)
}

const LEAF_LIGHT = { day: ['#ffc03e0a', '#47742125', '#112f2c69'], night: ['#689aaf52', '#1035538c', '#030f29c7'] }
const LEAF_SHADOW = { day: ['#334b145c', '#183a1b82', '#09211ecf'], night: ['#09294496', '#061a2cab', '#03081bd5'] }
const CROWN_SCALE = { avenue: .85, wild: 1 }
const SIDES = [-1, 1]

/** Broadleaf clusters use the same lit leaf cutouts in the woods and in town.
 * Keep clipped street crowns inside their beds and let the forest spread. */
export function drawBroadleaf(ctx: Context, variant: number, profile: PlantingProfile, night: boolean, turn: number): void {
  const time = night ? 'night' : 'day'
  const scale = profile.habit === 'hedge' ? CROWN_SCALE.avenue : CROWN_SCALE.wild
  const side = SIDES[variant % SIDES.length] ?? 1
  ctx.save()
  ctx.scale(scale * side, scale)
  spreadBranches(ctx, variant, night)
  ctx.restore()
  grade(ctx, LEAF_SHADOW[time], turn)
  drawLeafCrown(ctx, variant, night, scale, turn)
  if (profile.bed) {
    const { shoot, body, edge } = profile.leaves
    grade(ctx, [`${shoot}38`, `${body}58`, `${edge}6d`], turn)
  }
}

export function drawLeafCrown(ctx: Context, variant: number, night: boolean, scale: number, turn: number): void {
  ctx.save()
  ctx.scale(scale, scale)
  upperBranches(ctx, 'tree', variant, night)
  ctx.restore()
  grade(ctx, LEAF_LIGHT[night ? 'night' : 'day'], turn)
}

export function drawOakBase(ctx: Context, variant: number, night: boolean): void {
  softArtShadow(ctx, BANK, night, BANK.opacity)
  ctx.save()
  ctx.scale(SIDES[variant % SIDES.length] ?? 1, 1)
  spreadBranches(ctx, variant, night)
  ctx.restore()
  grade(ctx, LEAF_SHADOW[night ? 'night' : 'day'], 0)
}

// Three smaller sunlit boughs above the clipped avenue tree. These sit on
// their own transparent surface so the grate and the shaded branches stay put.
const PARK_TIPS = [
  { x: 12, y: 5, size: 35, angle: .72 }, { x: -12, y: 7, size: 38, angle: -.81 },
  { x: -4, y: -11, size: 43, angle: .25 },
] as const

export function drawParkTips(ctx: Context, variant: number, night: boolean): void {
  for (const [index, tip] of PARK_TIPS.entries()) {
    const cell = (variant + index) % WOODLAND_ATLAS.columns
    raisedCutout(ctx, LIFT.low, night, () => bough(ctx, ROW.leaf, cell, tip))
  }
  grade(ctx, night ? LEAF_LIGHT.night : LEAF_LIGHT.day, 0)
}
