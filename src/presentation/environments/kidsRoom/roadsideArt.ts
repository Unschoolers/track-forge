import type { KIDS_ZONE_KINDS, ZoneKind } from '@/domain/track/sceneryZones'
import { createArtCanvas } from '../meadowBitmapArt'
import { fillArtEllipse, flatArtColor, reliefFill } from '../zoneArtMaterials'
import { createGroundTileRandom } from '../groundTexture'

export type RoomKind = (typeof KIDS_ZONE_KINDS)[number]
export const ROOM_STRIP = { length: 192, depth: 112, axis: 61, density: 2, inside: 37 }
const { length, depth, density } = ROOM_STRIP
const HALF = .5
const PLASTIC = { rx: 2.7, ry: 2.7 }
const LAMP = { rx: 1.65, ry: 1.65 }
const FILAMENT = { rx: .8, ry: .8 }
const PATTERN = { seed: 937, flecks: 1800, start: 40, size: .75, scatter: 62 }
const SHELL = { shade: '#15112680', shine: '#fffce585', seam: '#252134ae' }
const EDGES = { glow: .66, fade: .9 }

type Box = { x: number; y: number; w: number; h: number }
type Lamp = { x: number; y: number; radius: number }

function tools(ctx: CanvasRenderingContext2D, night: boolean) {
  const color = (hex: string) => flatArtColor(hex, night)
  const rect = (fill: string | CanvasGradient, { x, y, w, h }: Box) => {
    ctx.fillStyle = fill
    ctx.fillRect(x, y, w, h)
  }
  const band = (fill: string, { y, h }: Pick<Box, 'y' | 'h'>) => rect(fill, { x: 0, y, w: length, h })
  const line = (path: string, ink: string, width: number) => {
    ctx.strokeStyle = ink
    ctx.lineWidth = width
    ctx.stroke(new Path2D(path))
  }
  const light = (tint: string, { x, y, radius }: Lamp) => {
    if (night) {
      const glow = ctx.createRadialGradient(x, y, 0, x, y, radius)
      glow.addColorStop(0, `${tint}a8`)
      glow.addColorStop(HALF, `${tint}32`)
      glow.addColorStop(1, `${tint}00`)
      fillArtEllipse(ctx, { x, y, rx: radius, ry: radius }, glow)
    }
    fillArtEllipse(ctx, { x, y, ...LAMP }, tint)
    fillArtEllipse(ctx, { x, y, ...FILAMENT }, '#ffffe8')
  }
  const face = (paint: string, { x, y, w, h, radius = 1 }: Box & { radius?: number }) => {
    const bounds = { x: x + w * HALF, y: y + h * HALF, rx: w * HALF, ry: h * HALF }
    ctx.fillStyle = reliefFill(ctx, bounds, { albedo: paint, finish: 'cloth' }, night)
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, radius)
    ctx.fill()
  }
  return { ctx, night, color, rect, face, band, light, line }
}
type Kit = ReturnType<typeof tools>

function wash({ ctx, rect, band, color, face, light }: Kit): void {
  band(color('#859b98'), { y: 37, h: 62 })
  const tile = { count: 10, rows: 3, pitch: 20, start: 39 }
  const porcelain = ['#9bded7', '#e2ece2'] as const
  for (let row = 0; row < tile.rows; row++) {
    for (let i = 0; i < tile.count; i++) {
      const x = i * length / tile.count, y = tile.start + tile.pitch * row
      face(porcelain[(row + i) % porcelain.length] ?? porcelain[0], { x, y, w: 18.6, h: 19.3 })
      rect('#ffffff4d', { x: x + 1, y: y + 1, w: 17, h: .8 })
    }
  }
  band(SHELL.shade, { y: 98, h: 4 })
  band(color('#f7ead9'), { y: 98, h: 1.5 })
  const drain = { length: 48, start: 5, gap: 3, inset: 2 }
  for (let x = 0; x < length; x += drain.length) {
    face('#718e9a', { x: x + drain.inset, y: 42, w: 44, h: 8 })
    for (let hole = drain.start; hole < drain.length - drain.gap; hole += drain.gap) {
      rect('#192d3ce6', { x: x + hole, y: 43.3, w: 1.35, h: 4.5 })
    }
  }
  const bubbles = [{ x: 7, y: 62, r: 4 }, { x: 14, y: 65, r: 2 }, { x: 67, y: 55, r: 3 },
    { x: 79, y: 64, r: 6 }, { x: 86, y: 71, r: 3 }, { x: 160, y: 73, r: 2 }]
  for (const { x, y, r } of bubbles) {
    fillArtEllipse(ctx, { x, y, rx: r, ry: r }, '#abf1fa6b')
    ctx.strokeStyle = '#effffecc'
    ctx.lineWidth = HALF
    ctx.stroke()
    fillArtEllipse(ctx, { x: x - r * HALF, y: y - r * HALF, ...FILAMENT }, '#fff')
  }
  light('#60ffe1', { x: 105, y: 45, radius: 28 })
}

function fort({ ctx, color, rect, face, band, line, light }: Kit): void {
  band(color('#773f50'), { y: 37, h: 42 })
  const folds = ['#d97773', '#ffbe8d', '#749bb0', '#af7a99'] as const
  const seam = { x: 4, y: 46, w: 39, h: 24, length: 2, gap: 2.5, gleam: 6, button: 22, cord: 1.7 }
  folds.forEach((fabric, i) => {
    const x = i * length / folds.length
    face(fabric, { x, y: 42, w: 47, h: 35, radius: 8 })
    rect('#fff4d550', { x: x + seam.gleam, y: 45, w: 34, h: 1 })
    ctx.setLineDash([seam.length, seam.gap])
    ctx.strokeStyle = '#622e567d'
    ctx.strokeRect(x + seam.x, seam.y, seam.w, seam.h)
    ctx.setLineDash([])
    face('#ebbc8a', { x: x + seam.button, y: 56, w: 4, h: 4, radius: 2 })
  })
  line('M0 42 Q24 54 48 42 T96 42 T144 42 T192 42', '#3d2634', seam.cord)
  const bulbs = [{ x: 12, y: 46 }, { x: 36, y: 46 }, { x: 60, y: 38 }, { x: 84, y: 38 },
    { x: 108, y: 46 }, { x: 132, y: 46 }, { x: 156, y: 38 }, { x: 180, y: 38 }]
  for (const bulb of bulbs) light('#ffca63', { ...bulb, radius: 20 })
}

function brick({ ctx, night, color, face, rect, band, light }: Kit): void {
  band(color('#809454'), { y: 37, h: 43 })
  const blocks = ['#ee5043', '#f3b631', '#3d8dc2', '#e25d3f', '#4daca2', '#ffc241'] as const
  const grid = { start: 4, step: 8, end: 32, top: 54, bottom: 63, curb: 12 }
  blocks.forEach((paint, i) => {
    const x = i * length / blocks.length
    rect(SHELL.shade, { x: x + 1, y: 51, w: 32, h: 23 })
    face(paint, { x, y: 49, w: 31.5, h: 20 })
    rect(SHELL.shine, { x: x + 1, y: 49.5, w: 30, h: 1 })
    for (let offset = grid.start; offset < grid.end; offset += grid.step) for (const y of [grid.top, grid.bottom]) {
      const stud = { x: x + offset, y, ...PLASTIC }
      fillArtEllipse(ctx, { ...stud, y: y + 1 }, SHELL.shade)
      fillArtEllipse(ctx, stud, reliefFill(ctx, stud, { albedo: paint, finish: 'skin' }, night))
    }
  })
  band(color('#d5d6be'), { y: 37, h: 11 })
  for (let x = 0; x < length; x += grid.curb) rect('#31394975', { x, y: 39, w: .75, h: 9 })
  light('#fff0aa', { x: 48, y: 44, radius: 23 })
  light('#fff0aa', { x: 144, y: 44, radius: 23 })
}

function desk({ ctx, color, band, line, rect, face, light }: Kit): void {
  band(color('#faebc8'), { y: 37, h: 61 })
  band('#21132a38', { y: 98, h: 2 })
  const ruler = { step: 4, major: 24, long: 10, short: 5, ruling: 12, red: 2.5, blue: 1.6 }
  for (let x = 0; x < length; x += ruler.ruling) rect('#738cc667', { x, y: 40, w: .65, h: 58 })
  line('M0 68 Q15 53 28 69 T56 68 T84 69 Q94 73 101 60 M142 62 L150 74 L175 59', color('#c25155'), ruler.red)
  line('M0 70 Q19 63 25 70 T48 70 M49 65 Q60 53 70 74 T98 66', color('#388daf'), ruler.blue)
  band(SHELL.shade, { y: 41, h: 18 })
  band(color('#f4bb50'), { y: 40, h: 16 })
  band(SHELL.shine, { y: 40, h: 1.5 })
  for (let x = 0; x < length; x += ruler.step) {
    rect('#62271fb8', { x, y: 41, w: .9, h: x % ruler.major === 0 ? ruler.long : ruler.short })
  }
  face('#286e9f', { x: 119, y: 61, w: 9, h: 13, radius: 4 })
  ctx.fillStyle = '#35629978'
  ctx.fill(new Path2D('M108 60 Q118 74 111 78 Q133 66 136 79 L130 61 Z'))
  light('#ffedb6', { x: 102, y: 55, radius: 48 })
}

function railway({ color, band, face, rect, light }: Kit): void {
  band(color('#8a562f'), { y: 37, h: 61 })
  band(color('#ce9757'), { y: 39, h: 37 })
  const rail = { pitch: 12, shadow: 3, sleeper: 2, near: 49, far: 65, pin: 5, joint: 96 }
  for (let x = 0; x < length; x += rail.pitch) {
    rect(SHELL.shade, { x: x + rail.shadow, y: 46, w: 7, h: 28 })
    face('#946341', { x: x + rail.sleeper, y: 44, w: 7, h: 28 })
    rect('#fff6c530', { x: x + rail.shadow, y: 45, w: 1, h: 26 })
    face('#c28b53', { x, y: 78, w: 11.5, h: 18 })
  }
  for (const y of [rail.near, rail.far]) {
    band('#3d2932', { y, h: 5 })
    band(color('#a6b7c5'), { y, h: 3.6 })
    band('#fffff6cd', { y, h: 1 })
    for (let x = rail.pin; x < length; x += rail.pitch) rect('#53413d', { x, y: y - 1, w: 1.6, h: 2 })
  }
  for (const x of [0, rail.joint]) rect('#593d2c', { x, y: 40, w: 1, h: 35 })
  face('#32394c', { x: 89, y: 71, w: 14, h: 8, radius: 2 })
  light('#ff6c52', { x: 93, y: 75, radius: 15 })
  light('#61dfa5', { x: 99, y: 75, radius: 10 })
}

function bed({ color, face, band, rect, light }: Kit): void {
  band(color('#211932'), { y: 37, h: 62 })
  const post = { step: 96, outer: 9, inset: 12, core: 16, left: 66, right: 72 }
  for (let x = 0; x < length; x += post.step) {
    face('#82503c', { x, y: 58, w: post.step, h: 17 })
    rect('#ffbf703d', { x, y: 60, w: post.step, h: 1 })
    rect('#160e2791', { x, y: 73, w: post.step, h: 5 })
    face('#542633', { x: x + post.outer, y: 46, w: 29, h: 32, radius: 5 })
    face('#a66a48', { x: x + post.outer, y: 43, w: 28, h: 31, radius: 5 })
    face('#cc9060', { x: x + post.inset, y: 46, w: 22, h: 25, radius: 4 })
    face('#734535', { x: x + post.core, y: 50, w: 14, h: 17, radius: 3 })
  }
  band(color('#433d75'), { y: 74, h: 7 })
  band(color('#9d7ab5'), { y: 74, h: 1.4 })
  for (const x of [post.left, post.right]) {
    light('#ffdc7b', { x, y: 51, radius: 9 })
    rect('#33221e', { x, y: 50, w: .8, h: 2 })
  }
}

function stand({ color, rect, band, face, light }: Kit): void {
  band(color('#41455a'), { y: 37, h: 47 })
  const rail = { step: 24, pair: 48, pitch: 6, last: 80, start: 56, lamp: 7, bulb: 4 }
  for (let y = rail.start; y <= rail.last; y += rail.pitch) band(color('#979aa2'), { y, h: 2 })
  for (let x = 0; x < length; x += rail.step) {
    face(x % rail.pair ? '#e14940' : '#f7e7c8', { x, y: 41, w: 23, h: 12, radius: 2 })
    rect('#fff4cc70', { x: x + 1, y: 42, w: 21, h: 1 })
    rect(SHELL.seam, { x: x + 1, y: 51, w: 23, h: 3 })
    for (let step = 0; step < rail.step; step += rail.pitch + rail.pitch) {
      rect('#f9ecd7', { x: x + step, y: 36, w: 6, h: 3 })
      rect('#f9ecd7', { x: x + step + rail.pitch, y: 39, w: 6, h: 3 })
    }
  }
  for (const x of [rail.pair, length - rail.pair]) {
    face('#272e40', { x: x - rail.lamp, y: 52, w: 14, h: 6 })
    for (const dx of [-rail.bulb, 0, rail.bulb]) light('#fff5d5', { x: x + dx, y: 55, radius: 18 })
  }
}

export const ROOM_FINISHES = {
  'kids-laundry': { paint: wash, tint: '#7edac188', base: '#77ada9' },
  'kids-cozy': { paint: fort, tint: '#c5786470', base: '#99465c' },
  'kids-bricks': { paint: brick, tint: '#63789e81', base: '#6e854c' },
  'kids-crafts': { paint: desk, tint: '#edc590a0', base: '#cf9f78' },
  'kids-toys': { paint: railway, tint: '#d9974685', base: '#72482e' },
  'kids-bedtime': { paint: bed, tint: '#09091cde', base: '#1f1432' },
  spectators: { paint: stand, tint: '#6b526b70', base: '#323044' },
} satisfies Record<RoomKind, { paint: (kit: Kit) => void; tint: string; base: string }>

export function isRoomKind(value: ZoneKind | undefined): value is RoomKind {
  return value !== undefined && Object.hasOwn(ROOM_FINISHES, value)
}

export function roomStrip(kind: RoomKind, night: boolean): HTMLCanvasElement {
  const { canvas, context } = createArtCanvas(length * density, depth * density)
  context.scale(density, density)
  const kit = tools(context, night)
  const finish = ROOM_FINISHES[kind]
  const base = context.createLinearGradient(0, 0, 0, depth)
  base.addColorStop(EDGES.glow, kit.color(finish.base))
  base.addColorStop(EDGES.fade, '#14102485')
  base.addColorStop(1, '#14102400')
  kit.rect(base, { x: 0, y: ROOM_STRIP.inside, w: length, h: depth - ROOM_STRIP.inside })
  finish.paint(kit)
  const random = createGroundTileRandom(0, PATTERN.seed)
  for (let i = 0; i < PATTERN.flecks; i++) {
    context.fillStyle = i % density ? '#fff6d61f' : '#2214281c'
    context.fillRect(random() * length, PATTERN.start + random() * PATTERN.scatter, PATTERN.size, PATTERN.size)
  }
  return canvas
}
