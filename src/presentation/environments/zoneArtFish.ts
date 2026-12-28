import { TAU } from '@/domain/config'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from './zoneArtMaterials'

interface Fish {
  readonly x: number
  readonly y: number
  readonly length: number
  readonly angle: number
  readonly bright: boolean
}
interface School {
  readonly scales: string
  readonly bright: string
  readonly fish: readonly Fish[]
}

const SCHOOLS = [
  { scales: '#658c81', bright: '#b29c6a', fish: [
    { x: -21, y: -14, length: 12, angle: -.26, bright: false },
    { x: -1, y: -2, length: 17, angle: -.21, bright: true },
    { x: 22, y: -11, length: 13, angle: -.17, bright: false },
    { x: 8, y: 18, length: 14, angle: -.47, bright: false },
    { x: -25, y: 10, length: 11, angle: -.43, bright: true },
  ] },
  { scales: '#5b8889', bright: '#9b9f77', fish: [
    { x: -15, y: -22, length: 12, angle: -.74, bright: false },
    { x: 6, y: -15, length: 15, angle: -.87, bright: true },
    { x: -21, y: 7, length: 12, angle: -.95, bright: false },
    { x: -1, y: 5, length: 14, angle: -.68, bright: false },
    { x: 19, y: 16, length: 16, angle: -.78, bright: true },
  ] },
  { scales: '#759580', bright: '#c19b6f', fish: [
    { x: -13, y: -14, length: 15, angle: .54, bright: true },
    { x: 11, y: -8, length: 12, angle: .77, bright: false },
    { x: 25, y: 6, length: 11, angle: .53, bright: false },
    { x: 5, y: 17, length: 16, angle: .42, bright: true },
  ] },
  { scales: '#698c78', bright: '#9ea787', fish: [
    { x: -23, y: -9, length: 11, angle: -.15, bright: false },
    { x: -5, y: -14, length: 16, angle: .05, bright: false },
    { x: 22, y: -13, length: 12, angle: .32, bright: true },
    { x: 7, y: 3, length: 17, angle: .15, bright: true },
    { x: -17, y: 19, length: 12, angle: .24, bright: false },
    { x: 23, y: 20, length: 11, angle: .36, bright: false },
  ] },
] as const satisfies readonly School[]

const PECTORAL_FINS = 'M1.8 -1.18 Q.2 -3.4 -2.3 -3.47 L-.91 -1.22Z M2.2 1 Q.15 3.65 -2.08 3.4 L-1.11 1.16Z'
const SWIM = { referenceLength: 15, drift: 1.6, turn: .05, tail: 1.65, frames: 4, stagger: .83 }
const FISH_SURFACE = {
  tail: {
    relief: .6, upperBend: .5, lowerBend: .58,
    upperRoot: .21, upperTip: -2.4, forkShoulder: -.64, forkCenter: .21, lowerShoulder: 1.2, lowerTip: 2.4,
  },
  body: {
    relief: .87, tailBend: .17, highlightBend: .12,
    tailTop: -.7, tailBottom: .68, highlightTail: -.32,
  },
  shadowOpacity: .24,
  brightOpacity: .81,
  shadedOpacity: .69,
}
const RIPPLE = {
  leading: { x: -3, rx: 10.7, ry: 4.6, expandX: .53, expandY: .25, start: 3.38, end: 4.5 },
  trailing: { x: -7.6, rx: 8.8, ry: 4.8, expandX: .72, start: 1.86, end: 2.53 },
}

function fishTail(ctx: CanvasRenderingContext2D, sway: number, albedo: string, night: boolean): void {
  const tail = { x: -5.3, y: sway, rx: 3.7, ry: 2.7 }
  const profile = FISH_SURFACE.tail
  const upperBend = sway * profile.upperBend, lowerBend = sway * profile.lowerBend
  const fork = new Path2D(`M-3 -.65 Q-5.1 ${profile.upperRoot + upperBend} -8.2 ${profile.upperTip + sway}
    Q-8.1 ${profile.forkShoulder + sway} -7.2 ${sway + profile.forkCenter}
    Q-8.1 ${profile.lowerShoulder + sway} -8.2 ${profile.lowerTip + sway}
    Q-5.1 ${lowerBend} -2.8 .61`)
  ctx.fillStyle = reliefFill(ctx, tail, { albedo, finish: 'scale' }, night, profile.relief)
  ctx.fill(fork)
}

function fishFins(ctx: CanvasRenderingContext2D, night: boolean): void {
  ctx.fillStyle = flatArtColor('#64837b', night)
  ctx.fill(new Path2D(PECTORAL_FINS))
}

function fishBody(ctx: CanvasRenderingContext2D, sway: number, albedo: string, night: boolean): void {
  const body = { x: .3, y: 0, rx: 5.4, ry: 2.35 }
  const profile = FISH_SURFACE.body
  const rootBend = sway * profile.tailBend
  const outline = new Path2D(`M5.7 -.28 C4.3 -2.3 .34 -3.25 -5 ${profile.tailTop + rootBend}
    C-5.4 -.17 -5.4 .37 -5 ${profile.tailBottom + rootBend} C.17 3.16 4.46 2.13 5.7 .36`)
  ctx.fillStyle = reliefFill(ctx, body, { albedo, finish: 'scale' }, night, profile.relief)
  ctx.fill(outline)
  ctx.strokeStyle = flatArtColor('#b6c8a0', night)
  ctx.lineWidth = .56
  const shine = new Path2D(`M-3.77 ${profile.highlightTail + sway * profile.highlightBend} Q.52 -1.75 3.43 -1.08`)
  ctx.stroke(shine)
  fillArtEllipse(ctx, { x: 3.88, y: -.94, rx: .46, ry: .46 }, flatArtColor('#254b4d', night))
  fillArtEllipse(ctx, { x: 3.76, y: 1.03, rx: .36, ry: .36 }, flatArtColor('#315855', night))
}

function surfaceRipple(ctx: CanvasRenderingContext2D, phase: number, night: boolean): void {
  const { leading, trailing } = RIPPLE
  ctx.globalAlpha *= .22
  ctx.strokeStyle = flatArtColor('#c7ded0', night)
  ctx.lineWidth = .69
  ctx.beginPath()
  ctx.ellipse(leading.x, 0, leading.rx + phase * leading.expandX, leading.ry + phase * leading.expandY, 0, leading.start, leading.end)
  ctx.ellipse(trailing.x, 0, trailing.rx + phase * trailing.expandX, trailing.ry, 0, trailing.start, trailing.end)
  ctx.stroke()
}

function paintFish(ctx: CanvasRenderingContext2D, fish: Fish, school: School, phase: number, night: boolean): void {
  const { x, y, length, angle, bright } = fish
  ctx.save()
  ctx.translate(x + Math.cos(angle) * Math.sin(phase) * SWIM.drift, y + Math.sin(angle) * Math.sin(phase) * SWIM.drift)
  ctx.rotate(angle + Math.cos(phase) * SWIM.turn)
  const scale = length / SWIM.referenceLength
  ctx.scale(scale, scale)
  softArtShadow(ctx, { x: 2.5, y: 2.9, rx: 8.4, ry: 3.8 }, night, FISH_SURFACE.shadowOpacity)
  ctx.globalAlpha *= bright ? FISH_SURFACE.brightOpacity : FISH_SURFACE.shadedOpacity
  const sway = Math.sin(phase) * SWIM.tail
  fishTail(ctx, sway, school.scales, night)
  fishFins(ctx, night)
  fishBody(ctx, sway, bright ? school.bright : school.scales, night)
  surfaceRipple(ctx, Math.cos(phase), night)
  ctx.restore()
}

export function drawZoneFish(ctx: CanvasRenderingContext2D, variant: number, frame: number, night: boolean): void {
  const school = SCHOOLS[variant] ?? SCHOOLS[0]
  for (const [index, fish] of school.fish.entries()) {
    paintFish(ctx, fish, school, frame * TAU / SWIM.frames + index * SWIM.stagger, night)
  }
}
