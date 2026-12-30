import { TAU } from '@/domain/config'
import { bankShadow, disc, enamel, halo, ink, shape, TERRACE_SHEET, type TerraceBrush } from '../terraceBrush'

export const DESERT_FRAMES = { cactus: 0, yucca: 1, crystal: 2, glint: 3, tumble: 4, shadow: 5, hawk: 6 }

const STRATA = { lip: 5, toe: 34, cut: .65, seam: 1.15, fissure: 1.7, width: 48, split: 24, grit: 260, slope: 27, size: 1.9 }
const BLOOM = { ribs: 11, petals: 6, core: 2, shade: 21, pin: .5, barrel: 13, flower: 5, rim: 1.4 }
const AGAVE = { spikes: 17, twist: 2.4, shorten: .025 }
const GEM = { halo: 20, seam: .7, edge: 1.6 }
const THORN = { turns: 14, thickness: 1.3, twig: .72 }

function sandFace({ ctx, night }: TerraceBrush, upper: boolean): void {
  const dark = upper ? '#54263c' : '#863a28'
  const rock = upper ? '#c85e46' : '#ec9045'
  const light = upper ? '#ffb668' : '#ffdc8f'
  const coat = enamel(ctx, STRATA.lip, STRATA.toe, light, rock, dark, rock, dark)
  shape(ctx, 'M0 6L24 4L47 8L59 7L81 4L137 7L153 5L170 4L189 6L216 7L246 4L275 8L297 5L320 6V32L296 35L272 31L239 34L201 30L155 33L119 32L96 35L60 31L33 34L0 32Z', coat)
  shape(ctx, 'M0 8L28 6L64 11L99 7L135 11L180 7L215 9L248 7L289 11L320 8V12L279 14L240 10L194 14L153 12L122 14L79 11L55 15L0 12Z', light)
  shape(ctx, 'M0 16L58 20L101 15L164 18L198 16L235 20L260 15L320 16V18L261 18L234 24L155 20L96 18L68 22L0 21Z', dark)
  ink(ctx, 'M0 23L44 25L66 24L83 21L95 21M118 20L141 23L187 22L226 26L261 21L320 23M28 30L89 28M146 29L171 28M252 28L296 29', light, STRATA.seam)
  ink(ctx, 'M0 8L28 6L64 11L99 7L135 11L180 7L215 9L248 7L289 11L320 8', '#fff7ca', STRATA.cut)
  if (night) shape(ctx, 'M0 6H320V33H0Z', upper ? '#241a52a6' : '#341e4e96')
  ink(ctx, 'M0 32L33 34L60 31L96 35L119 32L155 33L201 30L239 34L272 31L296 35L320 32',
    night ? '#ffd39e91' : '#ec9756', STRATA.cut)
}

function faults({ ctx, random, night }: TerraceBrush, upper: boolean): void {
  for (let x = STRATA.split; x < TERRACE_SHEET.period; x += STRATA.split + random() * STRATA.width) {
    ctx.save()
    ctx.translate(x, 0)
    shape(ctx, 'M-9 8L2 10L6 17L1 19L4 26L9 29L6 33L-4 32L-6 21L-2 14Z', '#34183366')
    ink(ctx, 'M0 7L5 16L1 20L4 27L-1 32M4 16L12 12', '#36192db0', STRATA.fissure)
    ink(ctx, 'M2 7L6 15L12 12M3 20L6 26L15 27', night ? '#9280a7' : '#ffc581', STRATA.seam)
    if (upper) {
      shape(ctx, 'M-11 14L-3 12L1 15L-5 21L-9 19ZM-2 22L0 20L2 24L-3 25Z', '#186a73')
      ink(ctx, 'M-10 16L-4 13L0 15M-7 18L-6 15M-2 23L1 21', night ? '#7efffa' : '#60e9d3', STRATA.seam)
    }
    ctx.restore()
  }
  for (let i = 0; i < STRATA.grit; i++) {
    ctx.fillStyle = random() > STRATA.cut ? '#ffe8af9a' : '#35113166'
    ctx.fillRect(random() * TERRACE_SHEET.period, STRATA.lip + random() * STRATA.slope, STRATA.size * random(), STRATA.cut)
  }
}

export function desertStrip(brush: TerraceBrush, upper: boolean): void {
  bankShadow(brush.ctx)
  sandFace(brush, upper)
  faults(brush, upper)
}

function cactus({ ctx, night }: TerraceBrush): void {
  halo(ctx, '#1d1123', BLOOM.shade)
  disc(ctx, BLOOM.barrel, '#1b4439')
  for (let i = 0; i < BLOOM.ribs; i++) {
    ctx.rotate(TAU / BLOOM.ribs)
    shape(ctx, 'M0 0Q-6-14 0-14Q6-14 0 0', night ? '#367e72' : '#7fa242')
    ink(ctx, 'M0-3V-14M-1-9L1-11M-1-11L1-9M-1-13L1-15', '#ffe699', BLOOM.pin)
  }
  ctx.translate(BLOOM.flower, -BLOOM.flower)
  for (let i = 0; i < BLOOM.petals; i++) {
    ctx.rotate(TAU / BLOOM.petals)
    shape(ctx, 'M0 0Q-5-5 0-7Q5-5 0 0', '#f43670')
    ink(ctx, 'M0-2L-1-6', '#ffacac', BLOOM.rim)
  }
  disc(ctx, BLOOM.core, '#ffec8a')
}

function agave({ ctx, night }: TerraceBrush): void {
  halo(ctx, '#180d28', BLOOM.shade)
  for (let i = 0; i < AGAVE.spikes; i++) {
    ctx.rotate(AGAVE.twist)
    ctx.scale(1 - AGAVE.shorten, 1 - AGAVE.shorten)
    shape(ctx, 'M0 2Q-6-8 1-21Q7-5 0 2', night ? '#176075' : '#23645d')
    shape(ctx, 'M0 0Q-5-8 1-21L1-5Z', night ? '#68afbb' : '#9bc96c')
    ink(ctx, 'M-2-10L1-21', '#ffeb99', BLOOM.pin)
  }
  disc(ctx, BLOOM.core, '#ffe885')
}

function crystal({ ctx, night }: TerraceBrush): void {
  halo(ctx, night ? '#3bfffd' : '#1d1c32', GEM.halo)
  shape(ctx, 'M-15 7L-12-6L-7-4L-4-12L2-16L8-8L7-2L14-5L16 4L6 12L-5 14Z', '#103e59')
  shape(ctx, 'M-14 5L-12-6L-6 2L-5 10ZM-4-12L2-16L7-7L3 10L-3 6ZM6 8L10-2L14-5L14 2Z', '#18b5ad')
  shape(ctx, 'M-4-12L2-16L2-5L-2 5ZM6 8L10-2L14-5ZM-14 5L-12-6L-9 4Z', '#9dfff5')
  ink(ctx, 'M-4-12L2-5L7-7M2-5V7M-6 2L-12-6M10-2L14 2', '#ebfffd', GEM.seam)
}

function tumble({ ctx }: TerraceBrush): void {
  halo(ctx, '#27101d', BLOOM.shade)
  for (let i = 0; i < THORN.turns; i++) {
    ctx.rotate(TAU / THORN.turns)
    ink(ctx, 'M-10 4Q16 8 10-11L4-18M11-9L15-11M10-12L9-17', '#5e2f28', THORN.thickness)
    ink(ctx, 'M-11 3Q16 7 9-11L4-18M-4-5L6-14L9-16', '#ffda8a', THORN.twig)
  }
}

function hawk({ ctx, night }: TerraceBrush, shadow: boolean): void {
  shape(ctx, 'M19 0L14 1L8 4L4 13L-4 20L-3 17L-8 19L-5 16L-10 16L-2 10L-5 4L-16 6L-18 0L-16-6L-5-4L-2-10L-10-16L-5-16L-8-19L-3-17L-4-20L4-13L8-4L14-1Z', shadow ? '#21172d73' : '#2d2033')
  if (shadow) return
  shape(ctx, 'M12 0L4 4L2 12L-5 16L0 10L-3 2L-13 3L-12-3L-3-2L0-10L-5-16L2-12L4-4Z', night ? '#aa87ac' : '#c97a4b')
  ink(ctx, 'M-3 13L2 9L4 3L11 0L4-3L2-9L-3-13M-13-4V4', '#fff3cc', GEM.edge)
  shape(ctx, 'M9-2L16 0L9 2Z', '#fffdeb')
}

export function desertDetail(brush: TerraceBrush, frame: number): void {
  switch (frame) {
    case DESERT_FRAMES.cactus:
      cactus(brush)
      break
    case DESERT_FRAMES.yucca:
      agave(brush)
      break
    case DESERT_FRAMES.crystal:
      crystal(brush)
      break
    case DESERT_FRAMES.tumble:
      tumble(brush)
      break
    case DESERT_FRAMES.glint:
      halo(brush.ctx, '#56ffe7', GEM.halo)
      shape(brush.ctx, 'M0-17L2-2L15 0L2 2L0 17L-2 2L-15 0L-2-2Z', '#e5ffff')
      break
    default:
      hawk(brush, frame === DESERT_FRAMES.shadow)
      break
  }
}
