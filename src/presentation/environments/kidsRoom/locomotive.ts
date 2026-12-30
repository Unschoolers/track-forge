import { fillArtEllipse, softArtShadow } from '../zoneArtMaterials'

type Context = CanvasRenderingContext2D
type Ink = string | CanvasGradient
const HALF = .5
const IRON = '#202336'
const METAL = '#fec555'
const GLINT = '#fff6c7'
const SUNSET = ['#6d2034', '#d3392a', '#ff8547', '#b62c2d', '#622134']
const EMBER = ['#361c37', '#983432', '#dd5b36', '#872538', '#271a30']
const TEAL = ['#102942', '#177989', '#71cfc3', '#236c83', '#163b56']
const INDIGO = ['#0e1d38', '#174358', '#40889c', '#17415c', '#0b192f']
const BRASS = ['#502b21', '#f6ac36', '#fff5ac', '#ce7a26', '#875126']
const STEEL = ['#171931', '#32374c', '#737c8c', '#333446', '#181b30']
const CARRIAGE = { depth: 1.5 }
const TRAIN = { cast: .83, body: 17, boiler: 12, rod: .84, steps: 4, cap: 8, shine: 3.1 }
const SIDES = [-1, 1]

function enamel(ctx: Context, colors: string[], half: number): CanvasGradient {
  const gradient = ctx.createLinearGradient(0, -half, 0, half)
  for (const [i, color] of colors.entries()) gradient.addColorStop(i / TRAIN.steps, color)
  return gradient
}

function paint(ctx: Context, path: string, ink: Ink): void {
  ctx.fillStyle = ink
  ctx.fill(new Path2D(path))
}

function trim(ctx: Context, path: string, ink: Ink, weight: number): void {
  ctx.strokeStyle = ink
  ctx.lineWidth = weight
  ctx.stroke(new Path2D(path))
}

function disc(ctx: Context, x: number, y: number, r: number, ink: Ink): void {
  fillArtEllipse(ctx, { x, y, rx: r, ry: r }, ink)
}

function lamp(ctx: Context, x: number, y: number, r: number, color: string): void {
  const fade = ctx.createRadialGradient(x, y, 0, x, y, r)
  fade.addColorStop(0, color)
  fade.addColorStop(1, '#ffa93600')
  disc(ctx, x, y, r, fade)
}

const DRIVER = { hubs: [{ x: -12 }, { x: 1 }, { x: 14 }, { x: 27 }], pin: .95, tread: 14, r: 2.4, inset: .9, rim: 1.65 }
function wheels(ctx: Context, side: number): void {
  ctx.save()
  ctx.scale(1, side)
  for (const { x } of DRIVER.hubs) {
    ctx.save()
    ctx.translate(x, DRIVER.tread)
    paint(ctx, 'M-5 -3H5V2Q5 4 3 4H-3Q-5 4 -5 2Z', IRON)
    paint(ctx, 'M-4 1H4V3H-4Z', '#b54733')
    disc(ctx, 0, DRIVER.inset, DRIVER.r, '#693837')
    disc(ctx, 0, DRIVER.inset, DRIVER.rim, METAL)
    ctx.restore()
  }
  ctx.restore()
}

/** A pressed-tin tank engine. Keep the yoke, stack and cab roof separate
 * so their travel and height differ from the running board. */
export function paintEngine(ctx: Context, night: boolean): void {
  softArtShadow(ctx, { x: 4, y: 6, rx: 46, ry: 24 }, night, TRAIN.cast)
  paint(ctx, 'M-47 -1.7H-37V1.7H-47ZM-40 -15H30L42 -7V7L30 15H-40Z', IRON)
  for (const side of SIDES) wheels(ctx, side)
  paint(ctx, 'M29 -15L43 -6V6L29 15Z', enamel(ctx, night ? EMBER : SUNSET, TRAIN.body))
  trim(ctx, 'M32 -11L40 -6M32 -6L42 -3M32 0H42M32 6L42 3M32 11L40 6', METAL, TRAIN.rod)
  paint(ctx, 'M-20 -12H31Q35 -12 35 -8V8Q35 12 31 12H-20Z', enamel(ctx, night ? EMBER : SUNSET, TRAIN.boiler))
  paint(ctx, 'M18 -12H32Q35 -12 35 -9V9Q35 12 32 12H18Z', enamel(ctx, STEEL, TRAIN.boiler))
  paint(ctx, 'M-7 -12H-5V12H-7ZM13 -12H15V12H13ZM29 -12H31V12H29ZM17 -12H18V12H17Z', enamel(ctx, BRASS, TRAIN.boiler))
  trim(ctx, 'M-17 -8H12Q22 -8 22 -2M-17 8H10L16 5', METAL, TRAIN.rod)
  paint(ctx, 'M-41 -17H-12V17H-41Z', IRON)
  paint(ctx, 'M-39 -15H-14V15H-39Z', enamel(ctx, BRASS, TRAIN.body))
  paint(ctx, 'M-37 -14H-16V-9H-37ZM-37 9H-16V14H-37Z', night ? GLINT : '#664139')
  paint(ctx, 'M-13 -15H-11V15H-13Z', METAL)
  paint(ctx, 'M34 -3H39V3H34Z', GLINT)
}

export function paintRoof(ctx: Context, night: boolean): void {
  paint(ctx, 'M-15 -13Q-15 -16 -12 -16H12Q15 -16 15 -13V13Q15 16 12 16H-12Q-15 16 -15 13Z', IRON)
  paint(ctx, 'M-14 -12Q-14 -15 -11 -15H11Q14 -15 14 -12V12Q14 15 11 15H-11Q-14 15 -14 12Z', enamel(ctx, night ? INDIGO : TEAL, TRAIN.body))
  trim(ctx, 'M-13 -11H13M-13 11H13M-10 -14V14M10 -14V14', METAL, TRAIN.rod)
  disc(ctx, 0, 0, TRAIN.cap, '#264353')
  trim(ctx, 'M-5 0H5M0 -5V5M-4 -4L4 4M4 -4L-4 4', GLINT, TRAIN.rod)
  disc(ctx, 0, 0, TRAIN.shine, '#ffa63a')
}

const FUNNEL = { rim: 7.2, brass: 6.35, lip: 5, bore: 3.3, offset: .45 }
export function paintFunnel(ctx: Context): void {
  disc(ctx, 0, 0, FUNNEL.rim, IRON)
  disc(ctx, 0, 0, FUNNEL.brass, enamel(ctx, BRASS, FUNNEL.rim))
  disc(ctx, -FUNNEL.offset, -FUNNEL.offset, FUNNEL.lip, '#43353c')
  disc(ctx, 0, 0, FUNNEL.bore, '#131324')
}

export function paintPiston(ctx: Context): void {
  trim(ctx, 'M-19 0H20', '#4b363c', DRIVER.r)
  trim(ctx, 'M-19 0H20', GLINT, TRAIN.rod)
  for (const { x } of DRIVER.hubs) disc(ctx, x - TRAIN.cap, 0, DRIVER.pin, METAL)
}

const WAGON = { shade: .71, edge: 13, cap: 8.2, sill: 11.3, left: -21, pitch: 8, end: 21, halo: 5 }
export function paintCoach(ctx: Context, night: boolean): void {
  softArtShadow(ctx, { x: 2, y: 4, rx: 35, ry: 22 }, night, WAGON.shade)
  paint(ctx, 'M-33 -2H33V2H-33ZM-24 -16H-15V16H-24ZM15 -16H24V16H15Z', IRON)
  paint(ctx, 'M-29 -14H29V14H-29Z', enamel(ctx, BRASS, WAGON.edge))
  paint(ctx, 'M-28 -13H28V13H-28Z', '#794538')
  for (const side of SIDES) {
    const y = side * WAGON.sill
    for (let x = WAGON.left; x < WAGON.end; x += WAGON.pitch) {
      ctx.fillStyle = night ? GLINT : '#91dcd9'
      ctx.fillRect(x, y - CARRIAGE.depth, WAGON.halo, CARRIAGE.depth + CARRIAGE.depth)
      if (night) lamp(ctx, x, y, WAGON.halo, '#ffb341a6')
    }
  }
  paint(ctx, 'M-28 -8H28V8H-28Z', enamel(ctx, night ? INDIGO : TEAL, WAGON.cap))
  trim(ctx, 'M-22 -8V8M-16 -8V8M-10 -8V8M-4 -8V8M2 -8V8M8 -8V8M14 -8V8M20 -8V8', '#1827329e', TRAIN.rod)
  trim(ctx, 'M-27 -5H27', '#fffcde85', TRAIN.rod)
}

const LOAD = { shade: .69, lid: 15, radius: 2, spacing: 4, turn: .7 }
export function paintTender(ctx: Context, night: boolean): void {
  softArtShadow(ctx, { x: 3, y: 5, rx: 26, ry: 20 }, night, LOAD.shade)
  paint(ctx, 'M-28 -2H27V2H-28ZM-16 -16H-8V16H-16ZM8 -16H16V16H8Z', IRON)
  paint(ctx, 'M-22 -14H22V14H-22Z', enamel(ctx, night ? EMBER : SUNSET, LOAD.lid))
  paint(ctx, 'M-19 -11H19V11H-19Z', '#342435')
  for (let y = -TRAIN.cap; y <= TRAIN.cap; y += LOAD.spacing) {
    for (let x = -DRIVER.tread; x <= DRIVER.tread; x += LOAD.spacing) {
      const n = Math.sin(x + y * LOAD.turn)
      disc(ctx, x + n, y, LOAD.radius + n * HALF, n > 0 ? '#41404d' : '#232235')
      disc(ctx, x + n - HALF, y - HALF, HALF, '#86868e')
    }
  }
  trim(ctx, 'M-20 -12H20V12H-20Z', METAL, TRAIN.rod)
}

const PUFFS = [
  { x: 0, y: 1, r: 8 }, { x: -5, y: -2, r: 5 }, { x: 4, y: -4, r: 6 }, { x: 6, y: 3, r: 4 },
]
export function paintSteam(ctx: Context, night: boolean): void {
  for (const { x, y, r } of PUFFS) {
    const fade = ctx.createRadialGradient(x, y, 0, x, y, r)
    fade.addColorStop(0, night ? '#b0c9ffb0' : '#fff9e6c9')
    fade.addColorStop(HALF, night ? '#acbadc68' : '#ffffff84')
    fade.addColorStop(1, '#e5e7fc00')
    disc(ctx, x, y, r, fade)
  }
}

export function paintBeam(ctx: Context): void {
  const beam = ctx.createLinearGradient(0, 0, BEAM.width, 0)
  beam.addColorStop(0, '#ffffc6ec')
  beam.addColorStop(1, '#ffcd5800')
  paint(ctx, 'M0 -2L60 -20V20L0 2Z', beam)
  lamp(ctx, 0, 0, BEAM.glow, '#ffdb71e3')
}
const BEAM = { width: 60, glow: 11 }
