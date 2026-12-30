import { raisedCutout } from './raisedCutout'
import { TAU } from '@/domain/config'
import { createGroundTileRandom } from './groundTexture'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from './zoneArtMaterials'

interface Stamp {
  readonly x: number
  readonly y: number
  readonly radius: number
  readonly turn: number
}

const REEDS = [
  { leaf: '#7a8b43', stem: '#a19b56', head: '#765139', stamps: [
    { x: -17, y: 7, radius: 22, turn: -.19 },
    { x: 10, y: 9, radius: 27, turn: .16 },
    { x: 24, y: 22, radius: 13, turn: .39 },
  ] },
  { leaf: '#66844a', stem: '#9e9a52', head: '#6a5038', stamps: [
    { x: -12, y: 16, radius: 26, turn: -.07 },
    { x: 17, y: 10, radius: 22, turn: .37 },
    { x: -25, y: 25, radius: 13, turn: -.39 },
  ] },
  { leaf: '#89964b', stem: '#a6a16a', head: '#805739', stamps: [
    { x: -19, y: 6, radius: 18, turn: -.32 },
    { x: 0, y: 14, radius: 26, turn: -.13 },
    { x: 20, y: 21, radius: 19, turn: .19 },
    { x: -21, y: 24, radius: 14, turn: -.38 },
  ] },
  { leaf: '#52754a', stem: '#819259', head: '#795d40', stamps: [
    { x: -16, y: 12, radius: 22, turn: -.4 },
    { x: 9, y: 16, radius: 29, turn: .09 },
    { x: 21, y: 19, radius: 14, turn: .45 },
  ] },
] as const satisfies readonly ReedStyle[]

interface ReedStyle {
  readonly leaf: string
  readonly stem: string
  readonly head: string
  readonly stamps: readonly Stamp[]
}

const BLADES = [
  { x: -.87, y: -.65, bow: -.18, w: .075 },
  { x: -.64, y: -.88, bow: -.06, w: .067 },
  { x: -.30, y: -1.12, bow: -.12, w: .075 },
  { x: .04, y: -1.24, bow: .15, w: .062 },
  { x: .32, y: -1.07, bow: .12, w: .081 },
  { x: .65, y: -.80, bow: .12, w: .091 },
  { x: .89, y: -.44, bow: .18, w: .081 },
  { x: -.54, y: -.36, bow: -.32, w: .079 },
  { x: .48, y: -.34, bow: .25, w: .069 },
]

const REED_BLADE = {
  relief: { across: .5, up: .53, spread: .36, height: .55 },
  leftEdge: { start: .52, bend: .26, width: 1.32, height: .77 },
  rightEdge: { bend: .41, width: 1.16, height: .54, root: .49, ground: .5 },
  rib: { start: -1.7, bend: .28, height: .62, tipX: .88, tipY: .91, alpha: .46 },
  growth: { shortest: .84, variation: .25, shadeChance: .3, salt: 0xa073b1 },
}
const CATTAIL = {
  stem: { bend: .27, height: .73, tip: 1.9 },
  rise: 3.7, head: { drop: .9, lean: .6 },
  tips: [{ x: -.27, y: -1.26 }, { x: .30, y: -1.1 }],
}
const REED_SHADOW = { x: 4, y: 2.1, width: .55, height: .21, alpha: .46 }

function reedBlade(ctx: CanvasRenderingContext2D, blade: typeof BLADES[number], size: number, color: string, night: boolean): void {
  const { x, y, bow, w } = blade
  const { relief, leftEdge, rightEdge, rib } = REED_BLADE
  const lean = x * size, height = y * size, bend = bow * size, width = w * size
  const area = { x: lean * relief.across, y: height * relief.up, rx: Math.abs(lean) * relief.spread + width, ry: -height * relief.height }
  ctx.fillStyle = reliefFill(ctx, area, { albedo: color, finish: 'leaf' }, night)
  ctx.beginPath()
  ctx.moveTo(-width * leftEdge.start, 0)
  ctx.quadraticCurveTo(lean * leftEdge.bend + bend - width * leftEdge.width, height * leftEdge.height, lean, height)
  ctx.quadraticCurveTo(lean * rightEdge.bend + bend + width * rightEdge.width, height * rightEdge.height, width * rightEdge.root, rightEdge.ground)
  ctx.fill()
  ctx.strokeStyle = flatArtColor('#a4ab69', night)
  ctx.lineWidth = .45
  ctx.globalAlpha *= rib.alpha
  ctx.beginPath()
  ctx.moveTo(0, rib.start)
  ctx.quadraticCurveTo(lean * rib.bend + bend, height * rib.height, lean * rib.tipX, height * rib.tipY)
  ctx.stroke()
  ctx.globalAlpha /= rib.alpha
}

function cattail(ctx: CanvasRenderingContext2D, x: number, y: number, style: ReedStyle, night: boolean): void {
  const { stem, head } = CATTAIL
  ctx.strokeStyle = flatArtColor(style.stem, night)
  ctx.lineWidth = .95
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(1, 0)
  ctx.quadraticCurveTo(x * stem.bend, y * stem.height, x, y - stem.tip)
  ctx.stroke()
  ctx.save()
  ctx.translate(x, y + head.drop)
  ctx.rotate(Math.atan2(x * head.lean, -y))
  const pod = { x: 0, y: 0, rx: 1.55, ry: 3.85 }
  const seed = reliefFill(ctx, pod, { albedo: style.head, finish: 'matte' }, night)
  raisedCutout(ctx, CATTAIL.rise, night, () => fillArtEllipse(ctx, pod, seed))
  fillArtEllipse(ctx, { x: -.55, y: -1.23, rx: .46, ry: 1.53 }, flatArtColor('#a6895e', night))
  ctx.restore()
}

export function drawZoneReeds(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  drawReedBed(ctx, variant, night)
  drawReedTops(ctx, variant, night)
}

export function drawReedBed(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const style = REEDS[variant] ?? REEDS[0]
  const shadow = REED_SHADOW
  for (const { x, y, radius: size } of style.stamps) {
    softArtShadow(ctx, { x: x + shadow.x, y: y + shadow.y, rx: size * shadow.width, ry: size * shadow.height }, night, shadow.alpha)
  }
}

export function drawReedTops(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const style = REEDS[variant] ?? REEDS[0]
  const { growth } = REED_BLADE
  const random = createGroundTileRandom(variant, growth.salt)
  for (const { x, y, radius: size, turn } of style.stamps) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(turn)
    for (const blade of BLADES) {
      const length = size * (growth.shortest + random() * growth.variation)
      reedBlade(ctx, blade, length, random() < growth.shadeChance ? '#405331' : style.leaf, night)
    }
    for (const tip of CATTAIL.tips) cattail(ctx, size * tip.x, size * tip.y, style, night)
    ctx.restore()
  }
}

interface LilyPad extends Stamp {
  readonly bloom: boolean
}
interface LilyStyle {
  readonly leaf: string
  readonly young: string
  readonly bloom: string
  readonly pads: readonly LilyPad[]
}

const LILIES = [
  { leaf: '#588c58', young: '#86a45b', bloom: '#ffdbc8', pads: [
    { x: -20, y: -15, radius: 13, turn: 2.2, bloom: false },
    { x: 6, y: -12, radius: 14, turn: 1.23, bloom: true },
    { x: 18, y: 15, radius: 12, turn: .34, bloom: false },
    { x: -11, y: 14, radius: 16, turn: -1.8, bloom: false },
    { x: -30, y: 18, radius: 9, turn: -.88, bloom: true },
  ] },
  { leaf: '#55876a', young: '#759967', bloom: '#f4b7c1', pads: [
    { x: -10, y: -21, radius: 13, turn: 1.48, bloom: true },
    { x: 13, y: -10, radius: 10, turn: 2.4, bloom: false },
    { x: -24, y: -4, radius: 15, turn: .36, bloom: false },
    { x: 2, y: 5, radius: 17, turn: -1.2, bloom: false },
    { x: 24, y: 18, radius: 14, turn: -2.55, bloom: true },
    { x: -13, y: 22, radius: 10, turn: 1.64, bloom: false },
  ] },
  { leaf: '#688d49', young: '#95a55e', bloom: '#f5e9c8', pads: [
    { x: -18, y: -23, radius: 10, turn: .65, bloom: false },
    { x: 4, y: -16, radius: 15, turn: 2.8, bloom: true },
    { x: -25, y: -2, radius: 15, turn: -1.48, bloom: true },
    { x: 18, y: 6, radius: 11, turn: .21, bloom: false },
    { x: -3, y: 11, radius: 17, turn: 2.8, bloom: false },
    { x: 24, y: 23, radius: 7, turn: -1.75, bloom: false },
  ] },
  { leaf: '#4e8364', young: '#78a16b', bloom: '#f4c4de', pads: [
    { x: 9, y: -24, radius: 12, turn: .23, bloom: false },
    { x: -14, y: -12, radius: 15, turn: -2.2, bloom: false },
    { x: 11, y: -2, radius: 17, turn: 1.2, bloom: true },
    { x: -27, y: 8, radius: 9, turn: -.37, bloom: true },
    { x: -7, y: 14, radius: 15, turn: 2.48, bloom: false },
    { x: 18, y: 23, radius: 12, turn: -2.61, bloom: false },
  ] },
] as const satisfies readonly LilyStyle[]

const LILY_PAD = {
  aspect: .9, relief: .48,
  notch: { angle: .23, x: .16, y: .14 },
  rim: { inset: .3, start: 3.52, end: 4.51 },
  shadow: { x: 1.1, y: 1.5, extraWidth: 2.4, extraHeight: 1.8, aspect: .91, alpha: .32 },
}
const LILY_VEINS = {
  spokes: [
    { angle: .34 }, { angle: .81 }, { angle: 1.37 }, { angle: 1.93 }, { angle: 2.51 }, { angle: 3.06 },
    { angle: 3.67 }, { angle: 4.24 }, { angle: 4.84 }, { angle: 5.46 }, { angle: 5.97 },
  ],
  root: { x: .14, y: .09 },
  curve: { angleX: .18, angleY: .2, x: .46, y: .38 },
  tip: { x: .89, y: .65 },
}
const LILY_FLOWER = { scale: 1.43, rise: 1.75, x: -.2, y: -.16, relief: .66, innerTurn: .62, innerPetalTurn: -.55, shadowOpacity: .42 }
const OUTER_PETALS = { count: 9, spread: 2.15, width: 1.08, height: 2.2 }
const BLUSH_PETALS = { count: 7, spread: 1.65, width: .83, height: 1.72 }
const INNER_PETALS = { count: 5, spread: 1.08, width: .62, height: 1.26 }

const LILY_RIPPLES = {
  first: { radius: 1.08, start: .24, end: 1.82 },
  second: { radius: 1.24, start: 3.55, end: 5.14 },
  width: .52,
  day: '#a6c8bd',
  night: '#c4e8e4',
  interval: 2,
  dayOpacity: .2,
  nightOpacity: .38,
}

function lilyRipples(ctx: CanvasRenderingContext2D, pad: LilyPad, night: boolean, index: number): void {
  if (index % LILY_RIPPLES.interval !== 0) return
  const { first, second, width, dayOpacity, nightOpacity } = LILY_RIPPLES
  ctx.save()
  ctx.translate(pad.x, pad.y)
  ctx.rotate(pad.turn)
  ctx.strokeStyle = flatArtColor(night ? LILY_RIPPLES.night : LILY_RIPPLES.day, night)
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.globalAlpha *= night ? nightOpacity : dayOpacity
  for (const arc of [first, second]) {
    ctx.beginPath()
    ctx.ellipse(0, 0, pad.radius * arc.radius, pad.radius * arc.radius * LILY_PAD.aspect, 0, arc.start, arc.end)
    ctx.stroke()
  }
  ctx.restore()
}

function petalRing(ctx: CanvasRenderingContext2D, ring: typeof OUTER_PETALS, tint: string, phase: number, night: boolean): void {
  for (let i = 0; i < ring.count; i++) {
    ctx.save()
    ctx.rotate(phase + i * TAU / ring.count)
    const petal = { x: 0, y: -ring.spread, rx: ring.width, ry: ring.height }
    fillArtEllipse(ctx, petal, reliefFill(ctx, petal, { albedo: tint, finish: 'leaf' }, night, LILY_FLOWER.relief))
    ctx.restore()
  }
}

function lilyBloom(ctx: CanvasRenderingContext2D, radius: number, style: LilyStyle, night: boolean): void {
  ctx.save()
  ctx.translate(radius * LILY_FLOWER.x, radius * LILY_FLOWER.y)
  ctx.scale(LILY_FLOWER.scale, LILY_FLOWER.scale)
  softArtShadow(ctx, { x: 2, y: 2.5, rx: 6.4, ry: 5 }, night, LILY_FLOWER.shadowOpacity)
  petalRing(ctx, OUTER_PETALS, '#fff8ed', 0, night)
  raisedCutout(ctx, LILY_FLOWER.rise, night, () => petalRing(ctx, BLUSH_PETALS, style.bloom, LILY_FLOWER.innerTurn, night))
  petalRing(ctx, INNER_PETALS, '#fff2e3', LILY_FLOWER.innerTurn * LILY_FLOWER.innerPetalTurn, night)
  fillArtEllipse(ctx, { x: -.18, y: -.18, rx: 1.28, ry: 1.12 }, flatArtColor('#d99b33', night))
  fillArtEllipse(ctx, { x: -.51, y: -.63, rx: .61, ry: .47 }, flatArtColor('#ffdc75', night))
  ctx.restore()
}

function lilyVeins(ctx: CanvasRenderingContext2D, radius: number, angle: number, night: boolean): void {
  const { root, curve, tip, spokes } = LILY_VEINS
  ctx.strokeStyle = flatArtColor('#a1b870', night)
  ctx.lineWidth = .45
  ctx.globalAlpha *= .52
  for (const spoke of spokes) {
    const d = angle + spoke.angle
    ctx.beginPath()
    ctx.moveTo(Math.cos(angle) * radius * root.x, Math.sin(angle) * radius * root.y)
    ctx.quadraticCurveTo(Math.cos(d - curve.angleX) * radius * curve.x, Math.sin(d - curve.angleY) * radius * curve.y,
      Math.cos(d) * radius * tip.x, Math.sin(d) * radius * tip.y)
    ctx.stroke()
  }
  ctx.globalAlpha /= .52
}

function lilySurface(ctx: CanvasRenderingContext2D, pad: LilyPad, color: string, night: boolean): void {
  const { x, y, radius, turn: angle } = pad
  const { aspect, relief, notch, rim } = LILY_PAD
  ctx.save()
  ctx.translate(x, y)
  const area = { x: 0, y: 0, rx: radius, ry: radius * aspect }
  ctx.beginPath()
  ctx.moveTo(Math.cos(angle) * radius * notch.x, Math.sin(angle) * radius * notch.y)
  ctx.ellipse(0, 0, area.rx, area.ry, 0, angle + notch.angle, angle + TAU - notch.angle)
  ctx.closePath()
  ctx.fillStyle = reliefFill(ctx, area, { albedo: color, finish: 'leaf' }, night, relief)
  ctx.fill()
  ctx.strokeStyle = flatArtColor('#304f36', night)
  ctx.lineWidth = .72
  ctx.stroke()
  ctx.beginPath()
  ctx.ellipse(0, 0, area.rx - rim.inset, area.ry - rim.inset, 0, rim.start, rim.end)
  ctx.strokeStyle = flatArtColor('#96af72', night)
  ctx.lineWidth = .62
  ctx.stroke()
  lilyVeins(ctx, radius, angle, night)
  ctx.restore()
}

export function drawZoneLilies(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  drawLilyRipples(ctx, variant, night)
  drawLilyPads(ctx, variant, night)
}

export function drawLilyRipples(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const style = LILIES[variant] ?? LILIES[0]
  for (const [index, pad] of style.pads.entries()) lilyRipples(ctx, pad, night, index)
}

export function drawLilyPads(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const style = LILIES[variant] ?? LILIES[0]
  const { shadow } = LILY_PAD
  for (const pad of style.pads) {
    const { x, y, radius, bloom } = pad
    softArtShadow(ctx, { x: x + shadow.x, y: y + shadow.y, rx: radius + shadow.extraWidth, ry: radius * shadow.aspect + shadow.extraHeight }, night, shadow.alpha)
    lilySurface(ctx, pad, bloom ? style.young : style.leaf, night)
    if (!bloom) continue
    ctx.save()
    ctx.translate(x, y)
    lilyBloom(ctx, radius, style, night)
    ctx.restore()
  }
}

interface PebbleStyle {
  readonly large: string
  readonly small: string
  readonly accent: string
  readonly stamps: readonly Stamp[]
}

const PEBBLES = [
  { large: '#877e6e', small: '#a39777', accent: '#b4a487', stamps: [
    { x: -11, y: -7, radius: 17, turn: .34 },
    { x: 13, y: 5, radius: 12, turn: -.45 },
    { x: -25, y: 10, radius: 8, turn: .87 },
    { x: 1, y: 17, radius: 8, turn: -.41 },
    { x: 28, y: 12, radius: 4, turn: 1.29 },
    { x: -23, y: -9, radius: 5, turn: .33 },
  ] },
  { large: '#898481', small: '#928773', accent: '#b4a99a', stamps: [
    { x: 10, y: -9, radius: 19, turn: .78 },
    { x: -12, y: 2, radius: 13, turn: -.58 },
    { x: -24, y: -12, radius: 7, turn: .42 },
    { x: 8, y: 17, radius: 6, turn: .47 },
    { x: 25, y: 12, radius: 7, turn: -.53 },
    { x: -27, y: 16, radius: 4, turn: .75 },
  ] },
  { large: '#847966', small: '#929475', accent: '#b9aa84', stamps: [
    { x: -16, y: -5, radius: 16, turn: -.1 },
    { x: 11, y: 2, radius: 14, turn: -.85 },
    { x: 26, y: -4, radius: 6, turn: .3 },
    { x: -24, y: 13, radius: 5, turn: -.45 },
    { x: 0, y: 16, radius: 7, turn: .66 },
    { x: 23, y: 19, radius: 4, turn: -.45 },
  ] },
  { large: '#7d8274', small: '#94826a', accent: '#b8b29a', stamps: [
    { x: -19, y: -8, radius: 13, turn: .22 },
    { x: 3, y: 0, radius: 19, turn: -.36 },
    { x: 14, y: 15, radius: 8, turn: .97 },
    { x: 28, y: 10, radius: 6, turn: .29 },
    { x: -17, y: 16, radius: 6, turn: -.75 },
    { x: -31, y: 6, radius: 3, turn: -.3 },
  ] },
] as const satisfies readonly PebbleStyle[]

const PEBBLE = {
  perimeter: [{ reach: 1 }, { reach: .88 }, { reach: .96 }, { reach: .96 }, { reach: 1.03 }, { reach: .83 }, { reach: .94 }],
  aspect: .68, relief: 1.05, smallRadius: 8, salt: 0x953cf1,
  base: { x: .35, y: 1.25, scale: 1.03 },
  shadow: { x: 2.3, y: 2.7, width: 1.18, height: .74, alpha: .43 },
  mica: { count: 12, center: .5, width: 1.31, height: .83, size: .22, variation: .047, aspect: .54 },
  ridge: {
    start: { x: -.7, y: -.14 },
    curveStart: { x: -.56, y: -.45 },
    curveEnd: { x: -.22, y: -.54 },
    end: { x: .18, y: -.49 },
    minWidth: .43, width: .055,
  },
}
const CORNER_PAIR_SIZE = 2

function pebbleOutline(ctx: CanvasRenderingContext2D, radius: number, turn: number, scale: number): void {
  const { perimeter, aspect } = PEBBLE
  const points = perimeter.map(({ reach }, i) => {
    const angle = turn + i * TAU / perimeter.length
    return { x: Math.cos(angle) * radius * reach * scale, y: Math.sin(angle) * radius * reach * scale * aspect }
  })
  ctx.beginPath()
  for (const [i, point] of points.entries()) {
    const next = points[(i + 1) % points.length] ?? point
    const cx = (point.x + next.x) / CORNER_PAIR_SIZE, cy = (point.y + next.y) / CORNER_PAIR_SIZE
    if (i === 0) ctx.moveTo(cx, cy)
    else ctx.quadraticCurveTo(point.x, point.y, cx, cy)
  }
  const first = points[0]
  const second = points[1]
  if (first && second) ctx.quadraticCurveTo(first.x, first.y, (first.x + second.x) / CORNER_PAIR_SIZE, (first.y + second.y) / CORNER_PAIR_SIZE)
  ctx.closePath()
}

function pebbleMica(ctx: CanvasRenderingContext2D, radius: number, color: string, night: boolean, random: () => number): void {
  const { mica } = PEBBLE
  ctx.globalAlpha *= .4
  for (let i = 0; i < mica.count; i++) {
    const x = (random() - mica.center) * radius * mica.width
    const y = (random() - mica.center) * radius * mica.height
    const rx = mica.size + random() * radius * mica.variation
    fillArtEllipse(ctx, { x, y, rx, ry: rx * mica.aspect }, flatArtColor(color, night))
  }
  ctx.globalAlpha /= .4
}

function pebbleSurface(ctx: CanvasRenderingContext2D, stone: Stamp, style: PebbleStyle, night: boolean, random: () => number): void {
  const { x, y, radius, turn } = stone
  const { base, aspect, smallRadius, relief, ridge } = PEBBLE
  ctx.save()
  ctx.translate(x + base.x, y + base.y)
  pebbleOutline(ctx, radius, turn, base.scale)
  ctx.fillStyle = flatArtColor('#3d4335', night)
  ctx.fill()
  ctx.translate(-base.x, -base.y)
  const area = { x: 0, y: 0, rx: radius, ry: radius * aspect }
  const albedo = radius > smallRadius ? style.large : style.small
  pebbleOutline(ctx, radius, turn, 1)
  ctx.fillStyle = reliefFill(ctx, area, { albedo, finish: 'stone' }, night, relief)
  ctx.fill()
  ctx.clip()
  ctx.strokeStyle = flatArtColor(style.accent, night)
  ctx.globalAlpha *= .51
  ctx.lineWidth = Math.max(ridge.minWidth, radius * ridge.width)
  ctx.beginPath()
  ctx.moveTo(radius * ridge.start.x, radius * ridge.start.y)
  ctx.bezierCurveTo(radius * ridge.curveStart.x, radius * ridge.curveStart.y, radius * ridge.curveEnd.x, radius * ridge.curveEnd.y,
    radius * ridge.end.x, radius * ridge.end.y)
  ctx.stroke()
  ctx.globalAlpha /= .51
  pebbleMica(ctx, radius, style.accent, night, random)
  ctx.restore()
}

export function drawZoneStones(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const style = PEBBLES[variant] ?? PEBBLES[0]
  const random = createGroundTileRandom(variant, PEBBLE.salt)
  const { shadow } = PEBBLE
  for (const { x, y, radius } of style.stamps) {
    softArtShadow(ctx, { x: x + shadow.x, y: y + shadow.y, rx: radius * shadow.width, ry: radius * shadow.height }, night, shadow.alpha)
  }
  for (const stone of style.stamps) pebbleSurface(ctx, stone, style, night, random)
}
