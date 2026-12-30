import { TAU } from '@/domain/config'
import { bankShadow, disc, enamel, halo, ink, shape, TERRACE_SHEET, type TerraceBrush } from '../terraceBrush'

export const ROOM_FRAMES = { base: 0, pinwheel: 1, gear: 2, star: 3, bulb: 4, shadow: 5, plane: 6 }
const LACQUER = ['#ff4258', '#ffc836', '#3dd498', '#44b3ff', '#b780ff']
const PAGE = { width: 80, top: 6, edge: 16, foot: 33, line: .63, pencil: 1.25, hole: 3, binding: 2.2 }
const TOY = { shade: 21, mount: 11, axle: 6, pin: 3, seam: .85, dot: 1.8, wheel: 13, rim: 9, teeth: 10, fins: 5 }
const NIGHT = { neon: 21, sticker: 1.5, light: 5, wick: 2, glow: 10 }

function notebook({ ctx, night }: TerraceBrush, color: string): void {
  const paper = enamel(ctx, PAGE.top, PAGE.foot, ...night
    ? ['#7983b1', '#8584ab', '#3e395f', '#211d38'] : ['#fffee2', '#fffcef', '#d7bfaf', '#957988'])
  shape(ctx, 'M0 6H80V32H0Z', paper)
  ink(ctx, 'M0 11H80M0 14H80M0 21H80M0 24H80M0 27H80M0 30H80', '#45459196', PAGE.line)
  ink(ctx, 'M28 6V17M30 6V17', '#d7326d99', PAGE.line)
  ink(ctx, 'M0 17H80M0 26H80M0 31H80', '#fff7e4af', PAGE.pencil)
  shape(ctx, 'M45 24H66L64 38L54 33L44 38Z', '#130f295e')
  shape(ctx, 'M44 22H64L62 36L53 31L42 36Z', color)
  ink(ctx, 'M46 23L45 32L53 29L60 33L62 23', '#fff1cea6', PAGE.line)
  ink(ctx, 'M42 11Q39 6 38 12T34 11M49 8L55 12L47 15Z M57 13q4-7 5-2t6 0', night ? '#ffe678' : '#2878ca', PAGE.pencil)
  ctx.translate(PAGE.edge, PAGE.edge)
  disc(ctx, PAGE.hole, '#3f3150')
  ink(ctx, 'M0 0C-9-21 9-15 4-7', '#3c435f', PAGE.hole)
  ink(ctx, 'M0-1C-9-21 8-15 4-7', '#c2d1f0', PAGE.binding)
  ink(ctx, 'M-2-5L-2-9Q0-14 4-11', '#ffffff', PAGE.pencil)
}

function sketchPad({ ctx, night }: TerraceBrush, color: string): void {
  const sheets = enamel(ctx, PAGE.top, PAGE.foot, ...night
    ? ['#bbc9f4', '#767ba4', '#4b5274', '#262446'] : ['#ffffe8', '#eddcc7', '#c6af99', '#715f66'])
  shape(ctx, 'M0 4H80V37H0Z', sheets)
  // Each sheaf bows slightly between clips. Alternate warm paper,
  // bright cut edges and deep seams where a divider casts a shadow.
  const dark = night ? '#1b1949ac' : '#5b3e567e'
  ink(ctx, 'M0 13Q28 15 80 13M0 21Q65 18 80 21M0 29Q44 31 80 29M0 36H80', dark, PAGE.binding)
  ink(ctx, 'M0 11Q40 13 80 11M0 17Q18 18 80 17M0 19Q64 16 80 19M0 24H80M0 27Q38 29 80 27M0 32Q29 31 80 32M0 35H80',
    night ? '#cbd8fe7d' : '#fffce4bd', PAGE.line)
  ink(ctx, 'M0 14Q28 16 80 14M0 22Q65 19 80 22M0 30Q44 32 80 30', color, PAGE.line)
  shape(ctx, 'M0 4H80V10H0Z', night ? '#a8bad6' : '#fff8da')
  ink(ctx, 'M0 7H80M27 4V10M30 4V10', '#476fc6aa', PAGE.line)
  ink(ctx, 'M0 9H80', '#fff9e6', PAGE.pencil)
  shape(ctx, 'M10 16H31L35 21L16 23Z', '#261d4870')
  shape(ctx, 'M10 14H31L33 19L13 20Z', color)
  ink(ctx, 'M14 16H27', '#fff8edbf', PAGE.line)
  shape(ctx, 'M51 28H69L64 38L60 35L54 38Z', '#2a1e3e85')
  shape(ctx, 'M50 26H66L63 37L58 33L52 36Z', color)
  ink(ctx, 'M52 27H65L63 33', '#ffffd3ae', PAGE.line)
  if (night) ink(ctx, 'M0 14Q28 16 80 14M51 26H66', '#fff6bc', PAGE.line)
}

export function roomStrip(brush: TerraceBrush, upper: boolean): void {
  const { ctx } = brush
  bankShadow(ctx)
  const step = PAGE.width
  for (let x = 0; x < TERRACE_SHEET.period; x += step) {
    ctx.save()
    ctx.translate(x, 0)
    const color = LACQUER[(x / step) % LACQUER.length] ?? '#ff7256'
    if (upper) sketchPad(brush, color)
    else notebook(brush, color)
    ctx.restore()
  }
}

function base({ ctx }: TerraceBrush): void {
  halo(ctx, '#351536', TOY.shade)
  disc(ctx, TOY.mount, '#432452')
  disc(ctx, TOY.rim, '#ffe483')
  disc(ctx, TOY.axle, '#967094')
}

function windmill({ ctx, night }: TerraceBrush): void {
  if (night) halo(ctx, '#fb7b98', TOY.shade)
  for (const color of LACQUER) {
    ctx.rotate(TAU / TOY.fins)
    shape(ctx, 'M0 0L-5-13L6-20L9-10Q10-4 0 0', color)
    shape(ctx, 'M0 0L-5-13L6-20L0-10Z', '#3d194766')
    ink(ctx, 'M0 0L6-20L9-10', '#ffffefce', TOY.seam)
  }
  disc(ctx, TOY.pin, '#7a3257')
  disc(ctx, TOY.dot, '#fffecc')
}

function gear({ ctx, night }: TerraceBrush): void {
  const color = night ? '#27d3e4' : '#0698ce'
  halo(ctx, '#2c122c', TOY.shade)
  for (let i = 0; i < TOY.teeth; i++) {
    ctx.rotate(TAU / TOY.teeth)
    shape(ctx, 'M-3-10L-2-17H2L3-10Z', color)
    ink(ctx, 'M-2-12V-17H2', '#c1feff', TOY.seam)
  }
  disc(ctx, TOY.wheel, color)
  disc(ctx, TOY.rim, '#0b457e')
  ink(ctx, 'M-8-1A8 8 0 0 0 7 4M-12 1A12 12 0 0 1 9-8', '#b6fbff', TOY.seam)
  disc(ctx, TOY.axle, '#ffac2c')
  disc(ctx, TOY.pin, '#ffeb89')
  ink(ctx, 'M-2-2L2 2', '#934b38', TOY.seam)
}

function sticker({ ctx, night }: TerraceBrush): void {
  halo(ctx, night ? '#a4ff79' : '#50152e', NIGHT.neon)
  const edge = 'M0-17L5-6L17-5L8 3L11 15L0 9L-11 15L-8 3L-17-5L-5-6Z'
  shape(ctx, edge, night ? '#d6ff73' : '#ffbc26')
  ink(ctx, edge, '#fffdd6', NIGHT.sticker)
  ink(ctx, 'M-4-3V0M4-3V0M-3 3Q0 6 3 3', '#6f4152', NIGHT.sticker)
}

function plane({ ctx, night }: TerraceBrush, shadow: boolean): void {
  const outline = 'M21 0L-17-15L-11-3L-19 0L-11 3L-17 15Z'
  shape(ctx, outline, shadow ? '#26133366' : '#fffedf')
  if (shadow) return
  shape(ctx, 'M21 0L-11-3L-19 0ZM21 0L-17 15L-11 3Z', night ? '#84dffd' : '#97c8fd')
  shape(ctx, 'M21 0L-11 3L-19 0Z', '#325498')
  ink(ctx, 'M-13-9L-6-11M-11-6L-1-9M-13 9L-6 11M-11 6L-1 9', '#ff4559', NIGHT.sticker)
  ink(ctx, outline, '#fffbe8', TOY.seam)
}

export function roomDetail(brush: TerraceBrush, frame: number): void {
  switch (frame) {
    case ROOM_FRAMES.base:
      base(brush)
      break
    case ROOM_FRAMES.pinwheel:
      windmill(brush)
      break
    case ROOM_FRAMES.gear:
      gear(brush)
      break
    case ROOM_FRAMES.star:
      sticker(brush)
      break
    case ROOM_FRAMES.bulb:
      halo(brush.ctx, '#ffbd26', NIGHT.neon)
      disc(brush.ctx, NIGHT.light, '#ffed5b')
      disc(brush.ctx, NIGHT.wick, '#fffdee')
      break
    default:
      plane(brush, frame === ROOM_FRAMES.shadow)
      break
  }
}
