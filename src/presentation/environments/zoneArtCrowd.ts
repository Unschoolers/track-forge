import { TAU } from '@/domain/config'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from './zoneArtMaterials'

type Pose = 'cheer' | 'wave' | 'lean' | 'flag'

interface Fan {
  readonly x: number
  readonly y: number
  readonly turn: number
  readonly shirt: string
  readonly skin: string
  readonly head: string
  readonly cap: boolean
  readonly pose: Pose
  readonly size: number
}

type Place = Pick<Fan, 'x' | 'y' | 'turn' | 'pose'>
const ROWS = [
  [
    { x: -31, y: 4, turn: -.12, pose: 'lean' },
    { x: -16, y: 0, turn: .10, pose: 'cheer' },
    { x: 1, y: 1, turn: -.12, pose: 'flag' },
    { x: 17, y: .1, turn: .16, pose: 'wave' },
    { x: 32, y: 5, turn: -.23, pose: 'cheer' },
    { x: -24, y: 18, turn: -.25, pose: 'wave' },
    { x: -7, y: 15, turn: .18, pose: 'lean' },
    { x: 12, y: 18, turn: .07, pose: 'cheer' },
    { x: 28, y: 21, turn: -.16, pose: 'flag' },
  ],
  [
    { x: -34, y: 5, turn: .29, pose: 'wave' },
    { x: -20, y: 1, turn: .16, pose: 'flag' },
    { x: -5, y: 4, turn: -.14, pose: 'lean' },
    { x: 13, y: 1, turn: -.18, pose: 'cheer' },
    { x: 29, y: 2, turn: -.35, pose: 'wave' },
    { x: -22, y: 18, turn: .2, pose: 'cheer' },
    { x: -1, y: 20, turn: -.07, pose: 'flag' },
    { x: 21, y: 17, turn: -.23, pose: 'lean' },
  ],
  [
    { x: -31, y: 3, turn: .11, pose: 'cheer' },
    { x: -15, y: -1, turn: -.09, pose: 'wave' },
    { x: 4, y: 0, turn: .24, pose: 'flag' },
    { x: 18, y: 4, turn: -.19, pose: 'lean' },
    { x: 33, y: 3, turn: -.08, pose: 'wave' },
    { x: -23, y: 19, turn: .13, pose: 'lean' },
    { x: -6, y: 17, turn: -.2, pose: 'cheer' },
    { x: 13, y: 21, turn: .12, pose: 'wave' },
  ],
  [
    { x: -34, y: 1, turn: .35, pose: 'wave' },
    { x: -18, y: 4, turn: -.13, pose: 'cheer' },
    { x: -1, y: .5, turn: -.03, pose: 'lean' },
    { x: 15, y: 1, turn: .05, pose: 'flag' },
    { x: 31, y: 4, turn: -.34, pose: 'cheer' },
    { x: -19, y: 19, turn: .17, pose: 'flag' },
    { x: 0, y: 16, turn: -.16, pose: 'wave' },
    { x: 18, y: 19, turn: -.11, pose: 'lean' },
    { x: 34, y: 19, turn: -.34, pose: 'wave' },
  ],
] as const satisfies readonly (readonly Place[])[]

const WARDROBES = [
  ['#c35736', '#dfb256', '#397d86', '#e4d7ad', '#9a5b56', '#526f97', '#6b8761', '#b47941', '#c97155'],
  ['#48918d', '#d68046', '#4c648c', '#e1c878', '#b55b57', '#c4c2a4', '#a9746f', '#617b5d', '#cb8860'],
  ['#cc8661', '#607996', '#d3ab4d', '#d3c9a6', '#9b5e5f', '#4b8580', '#b57b51', '#644e6b', '#72884f'],
  ['#977393', '#deae69', '#517d7b', '#d27148', '#c0bd9d', '#4f6991', '#ac5658', '#62836b', '#d29a62'],
] as const

const HEADS = [
  { skin: '#b68162', head: '#523731', cap: false, size: .88 },
  { skin: '#d6a784', head: '#c08d43', cap: true, size: 1.03 },
  { skin: '#915d4d', head: '#34526a', cap: true, size: 1.08 },
  { skin: '#e8bc91', head: '#5c3d31', cap: false, size: .91 },
  { skin: '#c79071', head: '#3d3333', cap: false, size: .93 },
  { skin: '#946741', head: '#c2b392', cap: true, size: 1.01 },
  { skin: '#d5a078', head: '#793d33', cap: false, size: 1.06 },
  { skin: '#a5785c', head: '#53485e', cap: true, size: .91 },
  { skin: '#e0b189', head: '#a47753', cap: false, size: .95 },
] as const

const HEAD_PALETTE_SHIFT = 2

function crowdFans(variant: number): Fan[] {
  const places = ROWS[variant] ?? ROWS[0]
  const wardrobe = WARDROBES[variant] ?? WARDROBES[0]
  return places.map((place, i) => {
    const person = HEADS[(i + variant * HEAD_PALETTE_SHIFT) % HEADS.length] ?? HEADS[0]
    return { ...person, ...place, shirt: wardrobe[i] ?? wardrobe[0] }
  })
}

interface Arm {
  readonly elbowX: number
  readonly elbowY: number
  readonly handX: number
  readonly handY: number
}

const ARMS: Record<Pose, readonly [Arm, Arm]> = {
  lean: [{ elbowX: -4.4, elbowY: -.9, handX: -4.6, handY: -2.8 }, { elbowX: 4.4, elbowY: -.8, handX: 3.5, handY: -3.1 }],
  wave: [{ elbowX: -4.5, elbowY: .5, handX: -4.25, handY: -2.09 }, { elbowX: 5.7, elbowY: -3.4, handX: 5.2, handY: -6.6 }],
  cheer: [{ elbowX: -5.6, elbowY: -3.45, handX: -5.1, handY: -6.15 }, { elbowX: 5.8, elbowY: -3.1, handX: 6, handY: -5.72 }],
  flag: [{ elbowX: -4.6, elbowY: -.45, handX: -4.89, handY: -2.7 }, { elbowX: 5.3, elbowY: -2.17, handX: 4.7, handY: -4.6 }],
}

const SHIRT_OUTLINE = 'M-4.1 -.32 Q-3.28 -2.32 0 -1.7 Q3.75 -2.16 4.36 -.33 Q4.56 1.34 3.25 3.78 Q0 4.77 -3.1 3.5 Q-4.7 1.79 -4.1 -.32Z'
const SHIRT_SEAMS = 'M-3.34 .66 Q-2.91 1.8 -2.57 2.55 M2.62 2.6 Q3.15 1.6 3.39 .7'
const HAIR_PART = 'M-1.96 -2.57 Q-1.87 -3.98 -.48 -4.24'
const FLAGPOLE = 'M0 1.3 L0 -7.45'
const ARM_PROFILE = {
  shoulder: { x: 3.3, y: .55 }, cuff: { x: 3.67, y: .35, rx: 1.65, ry: 1.38 }, handCurve: .56, handTop: .1,
}
const HEAD_PROFILE = { capRadius: 2.58, hairRadius: 2.51 }
const FLAG = {
  hand: ARMS.flag[1], restingAngle: -.15, swayAngle: .13,
  hem: { upperY: -8.12, upperFlex: .8, lowerY: -4, lowerFlex: .64 },
  stripe: { y: -6.47, flex: .76 },
}
const CHEER = { frames: 4, stagger: .75, wave: .8, oppositeArm: -.52 }
const CAST_SHADOW = { x: 3.95, y: 3.6, rx: 7.9, ry: 6.39, alpha: .39 }
const CONTACT_SHADOW = { x: .61, y: 4.95, rx: 4.85, ry: 2.97, alpha: .38 }

function fanFootwear(ctx: CanvasRenderingContext2D, night: boolean): void {
  const denim = flatArtColor('#414958', night)
  const trainers = flatArtColor('#c0b9a6', night)
  fillArtEllipse(ctx, { x: -2.3, y: 3.9, rx: 1.51, ry: 2.65 }, denim)
  fillArtEllipse(ctx, { x: 2.6, y: 4.4, rx: 1.58, ry: 2.59 }, denim)
  fillArtEllipse(ctx, { x: -2.58, y: 5.08, rx: 1.03, ry: .94 }, trainers)
  fillArtEllipse(ctx, { x: 2.65, y: 5.93, rx: 1.09, ry: 1.05 }, trainers)
}

function fanArm(ctx: CanvasRenderingContext2D, arm: Arm, fan: Fan, swing: number, night: boolean): void {
  const { elbowX, elbowY, handX, handY } = arm
  const side = Math.sign(elbowX)
  const { shoulder, cuff, handCurve, handTop } = ARM_PROFILE
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = flatArtColor('#574333', night)
  ctx.lineWidth = 2.65
  ctx.beginPath()
  ctx.moveTo(side * shoulder.x, shoulder.y)
  ctx.lineTo(elbowX, elbowY)
  ctx.quadraticCurveTo(handX + side * handCurve, handY + 1, handX + swing, handY)
  ctx.stroke()
  ctx.strokeStyle = flatArtColor(fan.skin, night)
  ctx.lineWidth = 1.8
  ctx.stroke()
  const sleeve = { ...cuff, x: side * cuff.x }
  fillArtEllipse(ctx, sleeve, reliefFill(ctx, sleeve, { albedo: fan.shirt, finish: 'cloth' }, night))
  fillArtEllipse(ctx, { x: handX + swing, y: handY - handTop, rx: 1.02, ry: 1.19 }, flatArtColor(fan.skin, night))
}

function fanTorso(ctx: CanvasRenderingContext2D, fan: Fan, night: boolean): void {
  const shoulders = { x: .1, y: .85, rx: 4.35, ry: 3.23 }
  const outline = new Path2D(SHIRT_OUTLINE)
  ctx.fillStyle = reliefFill(ctx, shoulders, { albedo: fan.shirt, finish: 'cloth' }, night)
  ctx.fill(outline)
  ctx.strokeStyle = flatArtColor('#51493e', night)
  ctx.lineWidth = .59
  ctx.stroke(outline)
  ctx.strokeStyle = flatArtColor('#f1d8ad', night)
  ctx.globalAlpha *= .32
  ctx.lineWidth = .52
  ctx.stroke(new Path2D(SHIRT_SEAMS))
  ctx.globalAlpha /= .32
}

function fanHead(ctx: CanvasRenderingContext2D, fan: Fan, night: boolean): void {
  const head = { x: .05, y: -2.02, rx: 2.72, ry: 2.84 }
  const hair = { x: -.03, y: -2.24, rx: 2.76, ry: fan.cap ? HEAD_PROFILE.capRadius : HEAD_PROFILE.hairRadius }
  fillArtEllipse(ctx, { ...head, rx: 2.94, y: -1.74 }, flatArtColor('#4a3e35', night))
  fillArtEllipse(ctx, { ...head, rx: 2.93, ry: 1.58 }, reliefFill(ctx, head, { albedo: fan.skin, finish: 'skin' }, night))
  if (fan.cap) {
    fillArtEllipse(ctx, { x: .15, y: -4.44, rx: 2.21, ry: 1.59 }, reliefFill(ctx, hair, { albedo: fan.head, finish: 'cloth' }, night))
  }
  fillArtEllipse(ctx, hair, reliefFill(ctx, hair, { albedo: fan.head, finish: 'matte' }, night))
  if (fan.cap) {
    fillArtEllipse(ctx, { x: -.41, y: -2.73, rx: .42, ry: .41 }, flatArtColor('#c8b48a', night))
    return
  }
  ctx.strokeStyle = flatArtColor('#a18568', night)
  ctx.lineWidth = .45
  ctx.stroke(new Path2D(HAIR_PART))
}

function crewFlag(ctx: CanvasRenderingContext2D, fan: Fan, swing: number, night: boolean): void {
  const { hand, hem, stripe } = FLAG
  ctx.save()
  ctx.translate(hand.handX + swing, hand.handY)
  ctx.rotate(FLAG.restingAngle + swing * FLAG.swayAngle)
  ctx.strokeStyle = flatArtColor('#b8b59f', night)
  ctx.lineWidth = .62
  ctx.stroke(new Path2D(FLAGPOLE))
  const flag = { x: 3.11, y: -5.15, rx: 3.3, ry: 2.25 }
  ctx.fillStyle = reliefFill(ctx, flag, { albedo: fan.shirt, finish: 'cloth' }, night)
  const cloth = new Path2D(`M0 -7.45 Q3 ${hem.upperY + swing * hem.upperFlex} 6.38 -6.68
    L6.32 -2.85 Q2.74 ${hem.lowerY + swing * hem.lowerFlex} 0 -3.52`)
  ctx.fill(cloth)
  ctx.strokeStyle = flatArtColor('#e7dcbc', night)
  ctx.lineWidth = .92
  ctx.stroke(new Path2D(`M1.24 -6.2 Q3.45 ${stripe.y + swing * stripe.flex} 5.49 -5.73`))
  ctx.restore()
}

function paintFan(ctx: CanvasRenderingContext2D, fan: Fan, phase: number, night: boolean): void {
  const movement = Math.sin(phase)
  const swing = fan.pose === 'lean' ? 0 : movement * CHEER.wave
  ctx.save()
  ctx.translate(fan.x, fan.y)
  ctx.rotate(fan.turn)
  ctx.scale(fan.size, fan.size)
  fanFootwear(ctx, night)
  const [left, right] = ARMS[fan.pose]
  fanArm(ctx, left, fan, swing * CHEER.oppositeArm, night)
  fanArm(ctx, right, fan, swing, night)
  fanTorso(ctx, fan, night)
  fanHead(ctx, fan, night)
  if (fan.pose === 'flag') crewFlag(ctx, fan, swing, night)
  ctx.restore()
}

const RAIL_SEGMENTS = [
  { left: -39, right: 31, y: -10.4, tilt: .81 },
  { left: -36, right: 32, y: -10.9, tilt: -1.35 },
  { left: -31, right: 38, y: -10.6, tilt: .9 },
  { left: -38, right: 36, y: -11.3, tilt: 1.1 },
] as const
const SAFETY_TAPE = { lowerEdge: .9, stripeLength: 4 }
const RAIL_POSTS = { left: 0, near: .34, far: .66, right: 1 }
const RAIL_POST_CENTER = .48

function crowdBarrier(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const { left, right, y, tilt } = RAIL_SEGMENTS[variant] ?? RAIL_SEGMENTS[0]
  const span = right - left
  ctx.lineCap = 'round'
  ctx.strokeStyle = flatArtColor('#494e48', night)
  ctx.lineWidth = 1.7
  ctx.beginPath()
  ctx.moveTo(left, y + SAFETY_TAPE.lowerEdge)
  ctx.lineTo(right, y + tilt + SAFETY_TAPE.lowerEdge)
  ctx.stroke()
  ctx.lineWidth = 1
  ctx.strokeStyle = flatArtColor('#eee5c7', night)
  ctx.beginPath()
  ctx.moveTo(left, y)
  ctx.lineTo(right, y + tilt)
  ctx.stroke()
  ctx.strokeStyle = flatArtColor('#c58056', night)
  ctx.setLineDash([SAFETY_TAPE.stripeLength, SAFETY_TAPE.stripeLength])
  ctx.stroke()
  ctx.setLineDash([])
  for (const fraction of Object.values(RAIL_POSTS)) {
    const x = left + span * fraction, top = y + tilt * fraction
    const post = { x, y: top + RAIL_POST_CENTER, rx: .92, ry: 1.82 }
    fillArtEllipse(ctx, post, reliefFill(ctx, post, { albedo: '#b7ab8c', finish: 'matte' }, night))
  }
}

export function drawZoneCrowd(ctx: CanvasRenderingContext2D, variant: number, frame: number, night: boolean): void {
  const crowd = crowdFans(variant)
  for (const fan of crowd) {
    softArtShadow(ctx, { ...CAST_SHADOW, x: fan.x + CAST_SHADOW.x, y: fan.y + CAST_SHADOW.y }, night, CAST_SHADOW.alpha)
    softArtShadow(ctx, { ...CONTACT_SHADOW, x: fan.x + CONTACT_SHADOW.x, y: fan.y + CONTACT_SHADOW.y }, night, CONTACT_SHADOW.alpha)
  }
  for (const [index, fan] of crowd.entries()) {
    paintFan(ctx, fan, frame * TAU / CHEER.frames + index * CHEER.stagger, night)
  }
  crowdBarrier(ctx, variant, night)
}
