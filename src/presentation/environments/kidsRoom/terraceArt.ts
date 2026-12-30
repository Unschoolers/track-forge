import { TAU } from '@/domain/config'
import { bankShadow, disc, enamel, halo, ink, shape, TERRACE_SHEET, type TerraceBrush } from '../terraceBrush'

export const ROOM_FRAMES = { base: 0, pinwheel: 1, gear: 2, star: 3, bulb: 4, shadow: 5, plane: 6 }
const LACQUER = ['#ff4258', '#ffc836', '#3dd498', '#44b3ff', '#b780ff']
const PAGE = { width: 80, top: 6, edge: 16, foot: 33, line: .63, pencil: 1.25, hole: 3, binding: 2.2 }
const RIM = { slot: 32, groove: .74, cord: 1.7, inset: 5, gloss: 1.3 }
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

function walnut({ ctx, night }: TerraceBrush, color: string): void {
  const wood = enamel(ctx, RIM.inset, PAGE.foot, ...night
    ? ['#875367', '#552d47', '#32203b', '#1b172f'] : ['#ffbb6d', '#994332', '#c77139', '#572233'])
  shape(ctx, 'M0 5H32V35H0Z', wood)
  ink(ctx, 'M0 7H32M0 14H32M0 29H32', '#ffcb9280', RIM.gloss)
  ink(ctx, 'M0 12Q12 9 32 12M0 25Q20 28 32 25M0 31H32', '#41172b9e', RIM.groove)
  shape(ctx, 'M1 6H31V13H1Z', '#55162b')
  shape(ctx, 'M2 6H30V11H2Z', color)
  ink(ctx, 'M3 10V7H29', '#fff6d1bc', RIM.gloss)
  ink(ctx, 'M0 18Q16 27 32 18', '#25162f', RIM.cord)
  ink(ctx, 'M0 17Q16 26 32 17', '#e99c59', RIM.groove)
  shape(ctx, 'M13 20H19V28H13Z', '#3a2945')
  ctx.translate(PAGE.edge, PAGE.foot - RIM.inset)
  if (night) halo(ctx, color, NIGHT.glow)
  disc(ctx, PAGE.hole, color)
  disc(ctx, TOY.dot, '#fff8c4')
}

export function roomStrip(brush: TerraceBrush, upper: boolean): void {
  const { ctx } = brush
  bankShadow(ctx)
  const step = upper ? RIM.slot : PAGE.width
  for (let x = 0; x < TERRACE_SHEET.period; x += step) {
    ctx.save()
    ctx.translate(x, 0)
    const color = LACQUER[(x / step) % LACQUER.length] ?? '#ff7256'
    if (upper) walnut(brush, color)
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
