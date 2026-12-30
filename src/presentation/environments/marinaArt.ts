import { TAU } from '@/domain/config'
import { createGroundTileRandom } from './groundTexture'
import { paintHarborLighter, paintHarborTug } from './harborVessels'
import { MARINA } from './marinaLayout'
import { raisedCutout } from './raisedCutout'
import { fillArtEllipse, softArtShadow } from './zoneArtMaterials'

interface Rect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
type Berth = typeof MARINA.hulls[number]
type WorkingVessel = typeof paintHarborTug

const HALF = .5
const PLANK = {
  width: 2.8, seam: .32, edge: .65, nail: .46, nailEndInset: 1.5, seed: 0x2871,
  hueRange: 10, valueRange: 14, nightHue: 23, dayHue: 34, nightValue: 29, dayValue: 50,
}
const ACCENTS = ['#8bd5dc', '#6ab8e4'] as const
const BERTHS = [
  [null, null],
  [paintHarborTug, null],
  [paintHarborLighter, paintHarborTug],
  [paintHarborTug, paintHarborLighter],
] as const
const LAMPS = [{ x: -4.5, y: -18 }, { x: 4.5, y: 12 }, { x: -10, y: 37 }, { x: 10, y: 37 }]
const LAMP = { post: 2.5, bulb: .9, glow: 6 }
const HEAD_SIGNALS = [
  { x: -11.7, direction: -1, glass: '#74444a', lit: '#ec586e', core: '#ffe2cf', water: '238,80,104' },
  { x: 11.7, direction: 1, glass: '#3f6f68', lit: '#62c8b7', core: '#d1fff0', water: '94,216,194' },
] as const
const SIGNAL = { y: 39.4, post: 1.26, lens: .77, core: .32 }
const SIGNAL_SPILL = [
  { x: .2, y: 42.1, width: 3.3, height: .62, alpha: .35 },
  { x: -.55, y: 44, width: 2.2, height: .55, alpha: .26 },
  { x: .75, y: 46.7, width: 1.3, height: .46, alpha: .17 },
] as const
const GLINT = { count: 5, width: 5, thickness: .7, seed: 0xb914, sideReach: 5, sideSpread: 5, gap: 2, center: 2, opacity: .25, fade: .035 }
const TIES = [
  { x: -16, y: -14, deck: -6, lead: -18 }, { x: -16, y: 26, deck: -6, lead: 31 },
  { x: 17, y: -4, deck: 6, lead: -9 }, { x: 17, y: 34, deck: 6, lead: 39 },
]
const CLEAT = { width: 2.5, height: 1.2, grit: .4, inset: .25, slack: 2 }
const BERTH = {
  standardWidth: 20, standardLength: 56,
  waterShadow: { x: 1, y: 2, width: .68, length: .54, opacity: .62 },
}
const YACHT = {
  deckShadow: { x: 1.5, y: 1.6 },
  bowVents: [{ x: -5.5, y: -20, width: 11, height: .8 }, { x: -4, y: -23, width: 8, height: .65 }],
  aftDeck: { x: -6.6, y: 15, width: 13.2, height: 7.6 },
  deckBoard: { x: -6.5, first: 16, end: 23, step: 1.7, width: 13, height: .32 },
  swimStep: { x: -4.2, y: 21.4, width: 8.4, height: 3.6 },
  beam: 10, hullHighlight: .45, glassHighlight: .48,
}
const CABIN = {
  rise: 2.8,
  base: { x: -7.6, y: -11, width: 15.2, height: 23.5 },
  gradient: { startX: -6, startY: -3, endX: 6, endY: 8 },
  roof: { x: -5.6, y: -3, width: 11.2, height: 9.3, shortHeight: 5.5 },
  roofVents: [{ x: -4.4, y: -2, width: 8.8, height: 1.1 }, { x: -4.4, y: 1.1, width: 8.8, height: .7 }],
  radar: [{ x: -1.6, y: -8.5, width: 3.2, height: .7 }, { x: -.35, y: -9.8, width: .7, height: 4.2 }],
}
const LANDING = { copingHeight: 10, copingJoint: 6, sideInset: 2 }
const DOCK_SHADOWS = [{ x: 3, y: 9, rx: 16, ry: 35, opacity: .68 }, { x: 1, y: 37, rx: 18, ry: 10, opacity: .52 }]
const WORKING_PIER = {
  abrasion: [
    { x: -2.1, y: -19, rx: .9, ry: 5.4 }, { x: -1.5, y: -15, rx: .7, ry: 2.8 },
    { x: .9, y: 7.8, rx: 1.7, ry: 6.9 }, { x: 2.2, y: 11.7, rx: 1, ry: 3.9 },
    { x: -1.4, y: 28.2, rx: 1.6, ry: 4.3 }, { x: -.1, y: 35, rx: 1, ry: 3.1 },
  ],
  fender: { stations: [{ y: -25 }, { y: -6.5 }, { y: 16 }, { y: 28 }], width: 1.4, height: 3.3 },
  stripe: { x: -12.2, y: 39.7, width: 24.4, height: .65 },
  chips: [{ x: -8.6, y: 39.7, width: 2.1, height: .65 }, { x: -.8, y: 39.7, width: 2.8, height: .65 }],
  coil: { x: 2.7, y: 23.6, rx: 1.75, ry: 1.4, innerRx: .8, innerRy: .65, width: .5 },
}
const LIFT = {
  footOffset: 9, y: 34.6, footSize: 2.4, rise: 3.5,
  beam: { x: -10.2, y: 33.8, width: 20.4, height: 1.9 },
  rail: { x: -9.8, y: 33.9, width: 19.6, height: .55 },
  trolley: { x: -2, y: 33.1, width: 4, height: 3.2 },
  drum: { x: -1, y: 33.3, width: 2, height: 2.4 },
}
const HULL_OUTLINE = `M 0 -28
  C -6 -24 -9.8 -18 -10 -8
  C -10.3 4 -9.4 19 -7.8 24
  Q 0 27 7.8 24
  C 9.4 19 10.3 4 10 -8
  C 9.8 -18 6 -24 0 -28 Z`
const CABIN_OUTLINE = `M -7 -6
  Q -5.5 -15.2 0 -15.8
  Q 5.5 -15.2 7 -6
  L 6.7 14 -6.7 14 Z`

function box(ctx: CanvasRenderingContext2D, { x, y, width, height }: Rect): void {
  ctx.fillRect(x, y, width, height)
}

function paintWood(ctx: CanvasRenderingContext2D, { x, y, width, height }: Rect, random: () => number, night: boolean): void {
  ctx.fillStyle = night ? '#211e20' : '#594737'
  ctx.fillRect(x, y, width, height)
  const end = y + height
  for (let plank = y; plank < end; plank += PLANK.width) {
    const height = Math.min(PLANK.width - PLANK.seam, end - plank)
    const hue = Math.floor((night ? PLANK.nightHue : PLANK.dayHue) + random() * PLANK.hueRange)
    const lightness = Math.floor((night ? PLANK.nightValue : PLANK.dayValue) + random() * PLANK.valueRange)
    ctx.fillStyle = `hsl(${hue} 28% ${lightness}%)`
    ctx.fillRect(x, plank, width, height)
    ctx.fillStyle = night ? '#978372' : '#e1c6a4'
    ctx.fillRect(x + PLANK.edge, plank, width - PLANK.edge - PLANK.edge, PLANK.seam)
    ctx.fillStyle = night ? '#302c2d' : '#655242'
    ctx.fillRect(x + 1, plank + 1, PLANK.nail, PLANK.nail)
    ctx.fillRect(x + width - PLANK.nailEndInset, plank + 1, PLANK.nail, PLANK.nail)
  }
  ctx.fillStyle = night ? '#51443a' : '#e5c19b'
  ctx.fillRect(x, y, PLANK.edge, height)
  ctx.fillStyle = night ? '#201d23' : '#6f5240'
  ctx.fillRect(x + width - PLANK.edge, y, PLANK.edge, height)
}

function paintDock(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const { landing, pier, head } = MARINA
  const random = createGroundTileRandom(variant, PLANK.seed)
  for (const shadow of DOCK_SHADOWS) softArtShadow(ctx, shadow, night, shadow.opacity)
  ctx.fillStyle = night ? '#302c2d' : '#75685d'
  box(ctx, landing)
  ctx.fillStyle = night ? '#57514b' : '#b9ad96'
  ctx.fillRect(landing.x + 1, landing.y + 1, landing.width - LANDING.sideInset, LANDING.copingHeight)
  ctx.fillStyle = night ? '#43403d' : '#958776'
  ctx.fillRect(landing.x + 1, landing.y + LANDING.copingJoint, landing.width - LANDING.sideInset, 1)
  paintWood(ctx, pier, random, night)
  paintWood(ctx, head, random, night)
}

function paintWorkingPier(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { abrasion, fender, stripe, chips, coil } = WORKING_PIER
  const scuff = night ? 'rgba(32,24,22,.28)' : 'rgba(72,52,41,.23)'
  for (const mark of abrasion) fillArtEllipse(ctx, mark, scuff)
  ctx.fillStyle = night ? '#30313a' : '#474645'
  const { x, width } = MARINA.pier
  for (const { y } of fender.stations) {
    ctx.fillRect(x, y, fender.width, fender.height)
    ctx.fillRect(x + width - fender.width, y, fender.width, fender.height)
  }
  ctx.fillStyle = night ? '#94784e' : '#d5ac62'
  box(ctx, stripe)
  ctx.fillStyle = scuff
  for (const chip of chips) box(ctx, chip)
  ctx.strokeStyle = night ? '#96816c' : '#d7bb90'
  ctx.lineWidth = coil.width
  ctx.beginPath()
  ctx.ellipse(coil.x, coil.y, coil.rx, coil.ry, 0, 0, TAU)
  ctx.stroke()
  ctx.beginPath()
  ctx.ellipse(coil.x, coil.y, coil.innerRx, coil.innerRy, 0, 0, TAU)
  ctx.stroke()
}

function paintHull(ctx: CanvasRenderingContext2D, night: boolean): void {
  const outline = new Path2D(HULL_OUTLINE)
  ctx.save()
  ctx.translate(YACHT.deckShadow.x, YACHT.deckShadow.y)
  ctx.fillStyle = night ? '#07141e' : '#213940'
  ctx.fill(outline)
  ctx.restore()
  const gradient = ctx.createLinearGradient(-YACHT.beam, 0, YACHT.beam, 0)
  gradient.addColorStop(0, night ? '#82969a' : '#e5f0e9')
  gradient.addColorStop(YACHT.hullHighlight, night ? '#dae1d8' : '#fffcf2')
  gradient.addColorStop(1, night ? '#627784' : '#a5bcc2')
  ctx.fillStyle = gradient
  ctx.fill(outline)
  ctx.lineWidth = .55
  ctx.strokeStyle = night ? '#405669' : '#7e9ba6'
  ctx.stroke(outline)
  ctx.fillStyle = night ? '#343e45' : '#466b78'
  for (const vent of YACHT.bowVents) box(ctx, vent)
  ctx.fillStyle = night ? '#91877f' : '#d6b595'
  box(ctx, YACHT.aftDeck)
  ctx.fillStyle = night ? '#3e393e' : '#9d795c'
  const board = YACHT.deckBoard
  for (let y = board.first; y < board.end; y += board.step) ctx.fillRect(board.x, y, board.width, board.height)
  ctx.fillStyle = night ? '#9aaba8' : '#e9f3ea'
  box(ctx, YACHT.swimStep)
}

function paintCabin(ctx: CanvasRenderingContext2D, accent: string, short: boolean, night: boolean): void {
  ctx.fillStyle = night ? '#344d64' : '#93aeb7'
  box(ctx, CABIN.base)
  const { startX, startY, endX, endY } = CABIN.gradient
  const glass = ctx.createLinearGradient(startX, startY, endX, endY)
  glass.addColorStop(0, night ? '#4788a1' : accent)
  glass.addColorStop(YACHT.glassHighlight, night ? '#1a415f' : '#3d798d')
  glass.addColorStop(1, '#122a46')
  const outline = new Path2D(CABIN_OUTLINE)
  raisedCutout(ctx, CABIN.rise, night, () => {
    ctx.fillStyle = glass
    ctx.fill(outline)
  })
  ctx.strokeStyle = night ? '#a1b5bf' : '#f0f5ec'
  ctx.lineWidth = .76
  ctx.stroke(outline)
  ctx.fillStyle = night ? '#a1b6bc' : '#e8f1ed'
  const roof = CABIN.roof
  box(ctx, { ...roof, height: short ? roof.shortHeight : roof.height })
  ctx.fillStyle = night ? '#475e6c' : '#afcad0'
  for (const vent of CABIN.roofVents) box(ctx, vent)
  ctx.fillStyle = night ? '#b0c5cb' : '#f9fcf1'
  for (const antenna of CABIN.radar) box(ctx, antenna)
}

function paintBoat(ctx: CanvasRenderingContext2D, boat: Berth, working: WorkingVessel | null, accent: string, night: boolean): void {
  const shadow = BERTH.waterShadow
  softArtShadow(ctx, { x: boat.x + shadow.x, y: boat.y + shadow.y, rx: boat.width * shadow.width, ry: boat.length * shadow.length }, night, shadow.opacity)
  ctx.save()
  ctx.translate(boat.x, boat.y)
  ctx.rotate(boat.turn)
  ctx.scale(boat.width / BERTH.standardWidth, boat.length / BERTH.standardLength)
  if (working) working(ctx, night)
  else {
    paintHull(ctx, night)
    paintCabin(ctx, accent, boat.short, night)
  }
  ctx.restore()
}

function paintMoorings(ctx: CanvasRenderingContext2D, night: boolean): void {
  for (const { x, y, deck, lead } of TIES) {
    ctx.lineWidth = .7
    ctx.strokeStyle = night ? '#9b9680' : '#e0d5b5'
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.quadraticCurveTo((x + deck) * HALF, y + CLEAT.slack, deck, lead)
    ctx.stroke()
    const left = deck - CLEAT.width * HALF
    const top = lead - CLEAT.height * HALF
    ctx.fillStyle = night ? '#31323a' : '#4b555a'
    ctx.fillRect(left, top, CLEAT.width, CLEAT.height)
    ctx.fillStyle = night ? '#999592' : '#acb4b0'
    ctx.fillRect(left + CLEAT.inset, top, CLEAT.width - CLEAT.inset - CLEAT.inset, CLEAT.grit)
  }
}

function paintPierFeet(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { footOffset, y, footSize } = LIFT
  const half = footSize * HALF
  ctx.fillStyle = night ? '#33393d' : '#535657'
  for (const x of [-footOffset, footOffset]) ctx.fillRect(x - half, y - half, footSize, footSize)
}

function paintPierLift(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { rise, beam, rail, trolley, drum } = LIFT
  raisedCutout(ctx, rise, night, () => {
    ctx.fillStyle = night ? '#866b43' : '#bb8e40'
    box(ctx, beam)
  })
  ctx.fillStyle = night ? '#bba16c' : '#e8c878'
  box(ctx, rail)
  ctx.fillStyle = night ? '#363e46' : '#595a51'
  box(ctx, trolley)
  ctx.fillStyle = night ? '#77818a' : '#adb0a3'
  box(ctx, drum)
}

function paintWaterLight(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const random = createGroundTileRandom(variant, GLINT.seed)
  for (const { x, y } of LAMPS) {
    for (let index = 0; index < GLINT.count; index++) {
      const glintX = x + Math.sign(x) * (GLINT.sideReach + random() * GLINT.sideSpread)
      const glintY = y + (index - GLINT.center) * GLINT.gap + random()
      const width = 1 + random() * (GLINT.width - index)
      ctx.fillStyle = night ? `rgba(255,189,87,${GLINT.opacity - index * GLINT.fade})` : 'rgba(197,242,238,.18)'
      ctx.fillRect(glintX - width * HALF, glintY, width, GLINT.thickness)
    }
  }
}

function paintLamps(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { bulb, glow, post } = LAMP
  for (const { x, y } of LAMPS) {
    if (night) {
      const light = ctx.createRadialGradient(x, y, 0, x, y, glow)
      light.addColorStop(0, 'rgba(255,197,112,.65)')
      light.addColorStop(1, 'rgba(255,147,57,0)')
      ctx.fillStyle = light
      ctx.fillRect(x - glow, y - glow, glow + glow, glow + glow)
    }
    ctx.fillStyle = night ? '#42383b' : '#4b4b4c'
    ctx.fillRect(x - post * HALF, y - post * HALF, post, post)
    ctx.fillStyle = night ? '#ffdda0' : '#e2d0a3'
    ctx.beginPath()
    ctx.ellipse(x, y, bulb, bulb, 0, 0, TAU)
    ctx.fill()
  }
}

function paintSignalSpill(ctx: CanvasRenderingContext2D): void {
  // Keep the three broken lines on the water side of the outer deck edge.
  for (const signal of HEAD_SIGNALS) {
    for (const ripple of SIGNAL_SPILL) {
      const left = signal.x + signal.direction * ripple.x - ripple.width * HALF
      ctx.fillStyle = `rgba(${signal.water},${ripple.alpha})`
      ctx.fillRect(left, ripple.y, ripple.width, ripple.height)
    }
  }
}

function paintHeadSignals(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { y, post, lens, core } = SIGNAL
  for (const { x, glass, lit, core: color } of HEAD_SIGNALS) {
    fillArtEllipse(ctx, { x, y, rx: post, ry: post }, night ? '#2a313a' : '#575353')
    fillArtEllipse(ctx, { x, y, rx: lens, ry: lens }, night ? lit : glass)
    if (night) fillArtEllipse(ctx, { x, y, rx: core, ry: core }, color)
  }
}

export function drawBerths(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const berths = BERTHS[variant] ?? BERTHS[0]
  const working = berths.some(Boolean)
  paintWaterLight(ctx, variant, night)
  if (night) paintSignalSpill(ctx)
  paintDock(ctx, variant, night)
  if (working) paintWorkingPier(ctx, night)
  paintMoorings(ctx, night)
  const accent = ACCENTS[variant] ?? ACCENTS[0]
  for (const [index, boat] of MARINA.hulls.entries()) paintBoat(ctx, boat, berths[index] ?? null, accent, night)
  if (working) paintPierFeet(ctx, night)
}

export function drawPierLights(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  if (BERTHS[variant]?.some(Boolean)) paintPierLift(ctx, night)
  paintLamps(ctx, night)
  paintHeadSignals(ctx, night)
}

export function drawMarina(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  drawBerths(ctx, variant, night)
  drawPierLights(ctx, variant, night)
}
