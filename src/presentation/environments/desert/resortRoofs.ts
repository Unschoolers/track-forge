import { TAU } from '@/domain/config'
import { drawGlassDome, type Dome } from '../glassDome'
import { raisedCutout } from '../raisedCutout'
import { drawRoofLantern, type Lantern } from '../roofGlazing'

type Context = CanvasRenderingContext2D
interface Resort {
  plan?: string
  inlay: string
  enamel: 'garnet' | 'ivory' | 'peacock' | 'plum'
  lights?: Lantern[]
  domes: Dome[]
}

// 256px Strip plans. Build up from the original resort and leave the water,
// roulette pockets, dice faces, marquees and moving light tracks exposed.
const ROOFS: readonly Resort[] = [
  {
    plan: 'M28 105Q34 41 100 25H156Q222 41 228 105L198 107Q189 60 128 60T58 107Z',
    inlay: 'M40 104Q56 40 128 40T216 104 M75 47L88 67 M181 47L168 67',
    enamel: 'garnet',
    domes: [
      { x: 38, y: 104, radius: 22, material: 'amber' }, { x: 218, y: 104, radius: 22, material: 'amber' },
      { x: 128, y: 49, radius: 31, material: 'marine' },
    ],
  },
  {
    inlay: 'M81 128H175 M128 81V175',
    enamel: 'ivory',
    domes: [{ x: 128, y: 128, radius: 30, material: 'amber' }],
  },
  {
    inlay: 'M55 40H201 M87 51V80 M99 51V76 M111 51V72 M123 51V68 M133 51V68 M145 51V72 M157 51V76 M169 51V80',
    enamel: 'ivory',
    domes: [{ x: 57, y: 44, radius: 16, material: 'marine' }, { x: 199, y: 44, radius: 16, material: 'marine' }],
  },
  {
    inlay: 'M62 62L194 194M194 62L62 194M74 74H182V182H74Z',
    enamel: 'plum',
    domes: [{ x: 128, y: 128, radius: 13, material: 'marine' }],
  },
  {
    inlay: 'M88 103H168 M113 58V176L128 189L143 176V58',
    enamel: 'peacock',
    lights: [{ x: 111, y: 53, w: 34, h: 118, metal: 'brass', profile: 'M111 67L128 53L145 67V156L128 171L111 156Z' }],
    domes: [{ x: 128, y: 97, radius: 21, material: 'amber' }],
  },
  {
    plan: 'M29 154C-7 -15 263 -15 227 154L197 150C216 19 40 19 59 150Z',
    inlay: 'M42 150C16 3 240 3 214 150 M36 87L67 99 M220 87L189 99',
    enamel: 'garnet',
    domes: [
      { x: 45, y: 148, radius: 21, material: 'ruby' }, { x: 211, y: 148, radius: 21, material: 'ruby' },
      { x: 88, y: 46, radius: 21, material: 'amber' }, { x: 168, y: 46, radius: 21, material: 'amber' },
    ],
  },
  {
    inlay: 'M44 174L68 163L99 191H157L188 163L212 174',
    enamel: 'plum',
    domes: [
      { x: 54, y: 175, radius: 16, material: 'amber' }, { x: 202, y: 175, radius: 16, material: 'amber' },
      { x: 128, y: 189, radius: 30, material: 'ruby' },
    ],
  },
  {
    inlay: 'M37 118H219M37 138H219M118 38V205M138 38V205',
    enamel: 'peacock',
    domes: [{ x: 128, y: 128, radius: 55, material: 'marine' }, { x: 128, y: 128, radius: 22, material: 'amber' }],
  },
]

const ENAMEL = {
  garnet: { day: '#ac4436', night: '#742248' }, ivory: { day: '#f5dec0', night: '#5b4566' },
  peacock: { day: '#146774', night: '#0b4058' }, plum: { day: '#472850', night: '#341349' },
}
const TRIM = { lift: 17, fascia: 9, cornice: 5, fillet: 2.4 }
const SUN = { top: 26, bottom: 201, shine: .29, dark: .57, glint: .82 }
const PYRAMID = { index: 3, center: 128, base: 52, peak: 32, lift: 21, rim: 3 }

function gold(ctx: Context, night: boolean): CanvasGradient {
  const { top, bottom, shine, dark, glint } = SUN
  const foil = ctx.createLinearGradient(top, top, bottom, bottom)
  foil.addColorStop(0, night ? '#ffa43f' : '#a36c21')
  foil.addColorStop(shine, '#fff0a8')
  foil.addColorStop(dark, night ? '#e57632' : '#ae6722')
  foil.addColorStop(glint, '#ffe999')
  foil.addColorStop(1, '#ab6527')
  return foil
}

function pyramid(ctx: Context, night: boolean, foil: CanvasGradient): void {
  const { center, base, peak, lift, rim } = PYRAMID
  const facets = night ? ['#143877', '#641e75', '#1f1b48', '#3f4e97'] : ['#528ca6', '#1c3257', '#142338', '#31648c']
  ctx.save()
  ctx.translate(center, center)
  for (const half of [base, peak]) {
    ctx.fillStyle = '#181931'
    raisedCutout(ctx, lift, night, () => ctx.fillRect(-half, -half, half + half, half + half))
    for (const color of facets) {
      ctx.beginPath()
      ctx.moveTo(-half, -half)
      ctx.lineTo(half, -half)
      ctx.lineTo(0, 0)
      ctx.closePath()
      ctx.fillStyle = color
      ctx.fill()
      ctx.strokeStyle = foil
      ctx.lineWidth = rim
      ctx.stroke()
      ctx.rotate(TAU / facets.length)
    }
  }
  ctx.restore()
}

/** Add the highest floors before the final neon and signage pass. */
export function drawResortRoof(ctx: Context, variant: number, night: boolean): void {
  const roof = ROOFS[variant]
  if (!roof) throw new Error('Unknown resort roof')
  const enamel = ENAMEL[roof.enamel]
  const path = roof.plan ? new Path2D(roof.plan) : cornice(variant)
  const foil = gold(ctx, night)
  ctx.save()
  ctx.lineJoin = 'round'
  const coating = ctx.createLinearGradient(SUN.top, SUN.top, SUN.top, SUN.bottom)
  const paint = night ? enamel.night : enamel.day
  coating.addColorStop(0, paint)
  coating.addColorStop(SUN.shine, night ? '#2f193fca' : '#642d2a7e')
  coating.addColorStop(SUN.dark, paint)
  coating.addColorStop(1, paint)
  ctx.fillStyle = coating
  raisedCutout(ctx, TRIM.lift, night, () => ctx.fill(path))
  ctx.lineWidth = TRIM.fascia
  ctx.strokeStyle = '#492333'
  ctx.stroke(path)
  ctx.lineWidth = TRIM.cornice
  ctx.strokeStyle = foil
  ctx.stroke(path)
  ctx.lineWidth = TRIM.fillet
  ctx.stroke(new Path2D(roof.inlay))
  if (variant === PYRAMID.index) pyramid(ctx, night, foil)
  for (const bay of roof.lights ?? []) drawRoofLantern(ctx, bay, night)
  for (const dome of roof.domes) drawGlassDome(ctx, dome, night)
  ctx.restore()
}

// Clockwise wall runs just inside the cornices. Chords follow the two curved
// façades. Leave the centre courtyards and the gaming tables open.
const FACADES = [
  [
    { x: 29, y: 104 }, { x: 35, y: 81 }, { x: 46, y: 61 }, { x: 62, y: 46 }, { x: 82, y: 34 },
    { x: 101, y: 27 }, { x: 155, y: 27 }, { x: 175, y: 34 }, { x: 194, y: 46 }, { x: 210, y: 61 },
    { x: 221, y: 81 }, { x: 227, y: 104 },
    { x: 199, y: 106 }, { x: 192, y: 86 }, { x: 177, y: 71 }, { x: 157, y: 62 }, { x: 128, y: 59 },
    { x: 99, y: 62 }, { x: 79, y: 71 }, { x: 64, y: 86 }, { x: 57, y: 106 },
  ],
  [
    { x: 120, y: 82 }, { x: 128, y: 74 }, { x: 136, y: 82 }, { x: 136, y: 111 }, { x: 145, y: 120 },
    { x: 174, y: 120 }, { x: 182, y: 128 }, { x: 174, y: 136 }, { x: 145, y: 136 }, { x: 136, y: 145 },
    { x: 136, y: 174 }, { x: 128, y: 182 }, { x: 120, y: 174 }, { x: 120, y: 145 }, { x: 111, y: 136 },
    { x: 82, y: 136 }, { x: 74, y: 128 }, { x: 82, y: 120 }, { x: 111, y: 120 }, { x: 120, y: 111 },
  ],
  [
    { x: 49, y: 30 }, { x: 207, y: 30 }, { x: 207, y: 53 }, { x: 180, y: 53 }, { x: 180, y: 93 },
    { x: 128, y: 76 }, { x: 76, y: 93 }, { x: 76, y: 53 }, { x: 49, y: 53 },
  ],
  [{ x: 62, y: 62 }, { x: 194, y: 62 }, { x: 194, y: 194 }, { x: 62, y: 194 }],
  [
    { x: 100, y: 44 }, { x: 156, y: 44 }, { x: 156, y: 93 }, { x: 177, y: 93 }, { x: 177, y: 112 },
    { x: 148, y: 112 }, { x: 148, y: 184 }, { x: 128, y: 199 }, { x: 108, y: 184 }, { x: 108, y: 112 },
    { x: 79, y: 112 }, { x: 79, y: 93 }, { x: 100, y: 93 },
  ],
  [
    { x: 29, y: 154 }, { x: 26, y: 125 }, { x: 30, y: 90 }, { x: 42, y: 64 }, { x: 60, y: 48 },
    { x: 81, y: 36 }, { x: 104, y: 30 }, { x: 128, y: 28 }, { x: 152, y: 30 }, { x: 175, y: 36 },
    { x: 196, y: 48 }, { x: 214, y: 64 }, { x: 226, y: 90 },
    { x: 230, y: 125 }, { x: 227, y: 154 }, { x: 197, y: 150 }, { x: 198, y: 122 }, { x: 192, y: 95 },
    { x: 176, y: 71 }, { x: 155, y: 57 }, { x: 128, y: 52 }, { x: 101, y: 57 }, { x: 80, y: 71 },
    { x: 64, y: 95 }, { x: 58, y: 122 }, { x: 59, y: 150 },
  ],
  [
    { x: 34, y: 172 }, { x: 68, y: 150 }, { x: 104, y: 179 }, { x: 128, y: 159 }, { x: 152, y: 179 },
    { x: 188, y: 150 }, { x: 222, y: 172 }, { x: 199, y: 199 }, { x: 57, y: 199 },
  ],
  [
    { x: 114, y: 30 }, { x: 142, y: 30 }, { x: 142, y: 72 }, { x: 184, y: 114 }, { x: 226, y: 114 },
    { x: 226, y: 142 }, { x: 184, y: 142 }, { x: 142, y: 184 }, { x: 142, y: 212 }, { x: 114, y: 212 },
    { x: 114, y: 184 }, { x: 72, y: 142 }, { x: 30, y: 142 }, { x: 30, y: 114 }, { x: 72, y: 114 },
    { x: 114, y: 72 },
  ],
] as const satisfies readonly (readonly { x: number; y: number }[])[]

function facade(variant: number) {
  const walls = FACADES[variant]
  if (!walls) throw new Error('Missing resort walls')
  return walls
}

export function resortWalls(variant: number) {
  return [facade(variant)]
}

function cornice(variant: number): Path2D {
  const rim = new Path2D()
  const walls = facade(variant)
  rim.moveTo(walls[0].x, walls[0].y)
  for (const { x, y } of walls.slice(1)) rim.lineTo(x, y)
  rim.closePath()
  return rim
}
