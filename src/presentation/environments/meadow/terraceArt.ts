import { TAU } from '@/domain/config'
import { fillArtPolygon, strokeArtPath } from '../zoneArtGeometry'
import { fillArtEllipse } from '../zoneArtMaterials'
import { TERRACE_SHEET, type TerraceBrush as Brush } from '../terraceBrush'

const HALF = .5
const SHADE = { halfway: .55, foot: .84, lip: .33, sun: .62, base: .78, shelf: .39 }
const STONE = {
  bottom: 24, top: 13, tall: 10, split: 6, minimum: 10, range: 27, chip: 2.2, ledge: 3.2,
  footing: 31, thickness: 15, crack: .48, stagger: 8, lean: 4,
}
const LOAM = {
  face: 12, base: 30, line: .44, shelf: 3.6, grains: 1060, stones: 9, pebble: 1.63, skew: .47, length: 1.35, grit: .98,
  band: 6, grain: 8, root: 17, branch: .8, reach: 7, fork: .2, spur: .47,
}
const TURF = {
  edge: 13, drift: 1.45, small: 2, span: 4, depth: 4.2, blade: .6, strand: 6,
  grit: 680, patch: 8, steps: 3, fall: 1.6, sprig: 4,
}
type Stop = [number, string]

function wash({ ctx }: Brush, y: number, to: number, stops: Stop[]): void {
  const brush = ctx.createLinearGradient(0, y, 0, to)
  for (const [at, color] of stops) brush.addColorStop(at, color)
  ctx.fillStyle = brush
  ctx.fillRect(0, y, TERRACE_SHEET.period, to - y)
}

function slab({ ctx, random, night }: Brush, x: number, top: number, w: number): void {
  const { tall, lean, chip, ledge, crack } = STONE
  const left = { x, y: top + random() * ledge }
  const crown = { x: x + w * random(), y: top - random() * chip }
  const right = { x: x + w, y: top + random() * ledge }
  const heel = { x: x + w - random() * lean, y: top + tall - random() * chip }
  const tip = { x: x + w * HALF, y: top + tall + random() * ledge }
  const toe = { x: x - random() * chip, y: top + tall }
  const front = { x: crown.x - random() * lean, y: crown.y + random() * ledge + chip }
  const color = night ? '#475b72' : '#85847b'
  fillArtPolygon(ctx, [left, crown, right, heel, tip, toe], color)
  fillArtPolygon(ctx, [left, front, tip, toe], random() > HALF ? '#17233e59' : '#aba99645')
  fillArtPolygon(ctx, [front, right, heel, tip], random() > HALF ? '#0c102a73' : '#16233743')
  fillArtPolygon(ctx, [left, crown, right, front], night ? '#79939d' : '#c5bd9c')
  strokeArtPath(ctx, [toe, left, crown], night ? '#1b3244' : '#343336', crack)
  strokeArtPath(ctx, [crown, right], night ? '#afced2aa' : '#fff5cfa6', crack)
}

function rockFace(brush: Brush): void {
  const { period } = TERRACE_SHEET
  const { minimum, range, stagger } = STONE
  const { random } = brush
  for (const top of [STONE.bottom, STONE.top]) {
    for (let x = -stagger; x < period;) {
      const width = minimum + range * random()
      slab(brush, x, top, width)
      x += width
    }
  }
  wash(brush, STONE.footing - STONE.thickness, STONE.footing + STONE.split,
    [[0, '#0a171b00'], [SHADE.halfway, '#15233419'], [SHADE.foot, '#141c2185'], [1, '#111b2000']])
}

function roots({ ctx, random, night }: Brush): void {
  const { period } = TERRACE_SHEET
  const { face, root, spur, branch, reach, fork } = LOAM
  for (let x = 0; x < period; x += root * (HALF + random())) {
    const tail = { x: x + reach * (random() - HALF), y: face + root * (HALF + HALF * random()) }
    const joint = { x: x + reach * (random() - HALF), y: (tail.y + face) * HALF }
    const start = { x, y: face }
    const color = night ? '#908579' : '#eeb574'
    strokeArtPath(ctx, [start, joint, tail], '#29183280', branch + spur)
    strokeArtPath(ctx, [start, joint, tail], color, spur)
    strokeArtPath(ctx, [joint, { x: x + reach * (random() - HALF), y: tail.y - fork }], color, fork)
  }
}

function soilFace(brush: Brush): void {
  const { ctx, random, night } = brush
  const { face, base, line, shelf, band, grain } = LOAM
  for (let y = face; y < base; y += band) {
    let last = { x: 0, y }
    for (let x = grain; x <= TERRACE_SHEET.period; x += grain) {
      const next = { x, y: y + Math.sin(x / band) * line + random() * shelf }
      strokeArtPath(ctx, [last, next], '#341b3239', shelf)
      strokeArtPath(ctx, [last, next], night ? '#9476698a' : '#ffc5788a', line)
      last = next
    }
  }
  roots(brush)
  const { grains, stones, grit, pebble, skew } = LOAM
  for (let i = 0; i < grains / stones; i++) {
    const x = random() * TERRACE_SHEET.period, y = base - random() * band + shelf
    const rx = pebble * (random() + HALF), ry = grit * (random() + HALF)
    fillArtEllipse(ctx, { x, y: y + skew, rx, ry }, '#131320b3')
    fillArtEllipse(ctx, { x, y, rx, ry }, night ? '#484251' : '#876143')
    fillArtEllipse(ctx, { x, y: y - skew, rx: rx * HALF, ry: ry * HALF }, night ? '#675c63' : '#c69f71')
  }
}

function stipple({ ctx, random, night }: Brush, stone: boolean): void {
  const { grains, length, grit, face, base, band } = LOAM
  for (let i = 0; i < grains; i++) {
    const x = random() * TERRACE_SHEET.period
    const y = face + random() * (base + band - face)
    const rx = random() * (stone ? grit : length)
    const fleck = night ? '#9ac6c14d' : '#ffe4aa55'
    fillArtEllipse(ctx, { x, y, rx, ry: grit * random() }, random() < HALF ? '#1d172751' : fleck)
  }
}

function sod(brush: Brush): void {
  const { ctx, random, night } = brush
  const { edge, drift, small, span, depth, blade, strand, grit, patch, steps, fall, sprig } = TURF
  const { period } = TERRACE_SHEET
  const moss = night ? '#286155' : '#47682e'
  const leaf = night ? '#448774' : '#89a244'
  for (let x = 0; x < period; x += small) {
    const y = edge + drift * Math.sin(TAU * x / period * patch) + random() * small
    const rx = small + random() * span, ry = drift + depth * random()
    fillArtEllipse(ctx, { x, y: y + fall, rx, ry }, '#121a21a6')
    fillArtEllipse(ctx, { x, y, rx, ry }, night ? '#193f3c' : '#365529')
    fillArtEllipse(ctx, { x, y: y - drift, rx, ry }, moss)
  }
  for (let i = 0; i < grit; i++) {
    const x = random() * period, y = edge + (random() - HALF) * strand
    const tip = { x: x + random() * sprig - small, y: y - random() * patch }
    const tint = random() > HALF ? leaf : moss
    strokeArtPath(ctx, [{ x, y }, tip], tint, blade * (1 + random()))
    fillArtEllipse(ctx, { x, y: y + steps, rx: random() * small, ry: blade }, tint)
  }
}

const IVY = {
  interval: 33, length: 12, spacing: 1.45, paired: 2, drop: 2.3, spread: 3,
  width: 1.9, size: 1.56, eye: .46, dim: 1.1, drift: 6, sway: .6,
}

function hangingIvy({ ctx, night, random }: Brush): void {
  const { interval, length, spacing, paired, drop, spread, width, size, eye, dim, drift, sway } = IVY
  for (let x = drift; x < TERRACE_SHEET.period; x += interval * (HALF + random())) {
    const count = length * (HALF + random() * HALF)
    const bend = (random() - HALF) * drift
    for (let i = 0; i < count; i++) {
      const y = TURF.edge + drop + i * spacing
      const px = x + bend * Math.sin(i * sway) + (i % paired - HALF) * spread
      const rx = width * (1 - HALF * i / count), ry = size * (HALF + random() * HALF)
      fillArtEllipse(ctx, { x: px, y: y + dim, rx, ry }, '#0b1520bb')
      fillArtEllipse(ctx, { x: px, y, rx, ry }, night ? '#205348' : '#456923')
      fillArtEllipse(ctx, { x: px - eye, y: y - eye, rx, ry: ry * HALF }, night ? '#599084' : '#a2b94a')
    }
  }
}

export function paintMeadowStrip(brush: Brush, stone: boolean): void {
  const { night } = brush
  const { strip } = TERRACE_SHEET
  const sun = night ? '#654f4e' : '#bd7e4b'
  const base = night ? '#222334' : '#65402b'
  wash(brush, 0, strip, [[0, '#06161d00'], [SHADE.lip, '#192c24a0'], [SHADE.sun, '#09121bd9'], [SHADE.base, '#0a17208c'], [1, '#051a1900']])
  wash(brush, LOAM.face, LOAM.base, [[0, base], [SHADE.sun, stone ? base : sun], [1, base]])
  if (stone) rockFace(brush)
  else soilFace(brush)
  stipple(brush, stone)
  wash(brush, TURF.edge, LOAM.base, [[0, '#0a1624eb'], [SHADE.shelf, '#06122364'], [1, '#12122100']])
  sod(brush)
  hangingIvy(brush)
}
