import { raisedCutout } from './raisedCutout'
import { fillArtPolygon } from './zoneArtGeometry'
import { TAU } from '@/domain/config'
import { ZONE_ANIMATION_FRAMES } from './zoneMotion'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from './zoneArtMaterials'

type Pose = 'cheer' | 'wave' | 'lean' | 'flag'

interface Fan {
  readonly x: number
  readonly y: number
  readonly turn: number
  readonly shirt: string
  readonly trim: string
  readonly pennant: string
  readonly skin: string
  readonly head: string
  readonly cap: boolean
  readonly pose: Pose
  readonly size: number
}

type Place = Pick<Fan, 'x' | 'y' | 'turn' | 'pose'>
const ROWS = [
  [
    { x: -29, y: -7, turn: -.08, pose: 'cheer' },
    { x: -2, y: -10, turn: .02, pose: 'lean' },
    { x: 26, y: -3.5, turn: -.08, pose: 'flag' },
    { x: -17, y: 21.5, turn: .12, pose: 'cheer' },
    { x: 6, y: 24, turn: -.09, pose: 'wave' },
  ],
  [
    { x: -30, y: -9, turn: .08, pose: 'cheer' },
    { x: -5.5, y: -3, turn: .05, pose: 'flag' },
    { x: 28, y: -8, turn: -.14, pose: 'cheer' },
    { x: -29, y: 19, turn: .05, pose: 'wave' },
    { x: 2, y: 22, turn: -.12, pose: 'lean' },
    { x: 29, y: 18, turn: -.13, pose: 'lean' },
  ],
  [
    { x: -29, y: -8, turn: -.04, pose: 'lean' },
    { x: 0, y: -10, turn: .09, pose: 'cheer' },
    { x: 27, y: -2.5, turn: -.12, pose: 'flag' },
    { x: -14, y: 22.5, turn: .12, pose: 'cheer' },
    { x: 10, y: 25, turn: -.11, pose: 'wave' },
  ],
  [
    { x: -30, y: -9, turn: -.05, pose: 'cheer' },
    { x: -4.5, y: -5, turn: .04, pose: 'flag' },
    { x: 29, y: -9, turn: -.12, pose: 'cheer' },
    { x: -30, y: 19, turn: .10, pose: 'lean' },
    { x: -10.5, y: 26, turn: -.06, pose: 'wave' },
    { x: 27, y: 18, turn: -.13, pose: 'lean' },
  ],
] as const satisfies readonly (readonly Place[])[]

const WARDROBES = [
  { shirts: ['#d9543e', '#ba5146', '#e66c38', '#d64b49', '#526b95'], trim: '#ffe8a5', pennant: '#ffd05c' },
  { shirts: ['#2788a8', '#3595bb', '#1f6f9d', '#43678c', '#307d9e', '#67a9ad'], trim: '#d8f4ec', pennant: '#55d3ed' },
  { shirts: ['#8b62af', '#9a58bc', '#bc5e96', '#8955b3', '#686aa5'], trim: '#ffe3a2', pennant: '#ef97cb' },
  { shirts: ['#d18835', '#eca441', '#d78425', '#876ea2', '#d6a255', '#c7703f'], trim: '#f9f0bf', pennant: '#f7ba58' },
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
const FAN_SIZE_SCALE = 1.85

function crowdFans(variant: number): Fan[] {
  const places = ROWS[variant] ?? ROWS[0]
  const wardrobe = WARDROBES[variant] ?? WARDROBES[0]
  return places.map((place, i) => {
    const person = HEADS[(i + variant * HEAD_PALETTE_SHIFT) % HEADS.length] ?? HEADS[0]
    return {
      ...person, ...place, size: person.size * FAN_SIZE_SCALE,
      shirt: wardrobe.shirts[i] ?? wardrobe.shirts[0], trim: wardrobe.trim, pennant: wardrobe.pennant,
    }
  })
}

interface Arm {
  readonly elbowX: number
  readonly elbowY: number
  readonly handX: number
  readonly handY: number
}

type ArmPair = readonly [Arm, Arm]
interface PoseMotion {
  readonly lowered: ArmPair
  readonly raised?: ArmPair
  readonly rise: number
}

const WAVE_REST = { elbowX: -4.5, elbowY: .5, handX: -4.25, handY: -2.09 }
const FLAG_REST = { elbowX: -4.6, elbowY: -.45, handX: -4.89, handY: -2.7 }
const MOTION: Record<Pose, PoseMotion> = {
  lean: {
    lowered: [{ elbowX: -4.4, elbowY: -.9, handX: -4.6, handY: -2.8 }, { elbowX: 4.4, elbowY: -.8, handX: 3.5, handY: -3.1 }],
    rise: 0,
  },
  wave: {
    lowered: [WAVE_REST, { elbowX: 5.85, elbowY: -1, handX: 7.6, handY: -1.42 }],
    raised: [WAVE_REST, { elbowX: 5, elbowY: -3.8, handX: 4.15, handY: -8.15 }],
    rise: .43,
  },
  cheer: {
    lowered: [{ elbowX: -5.4, elbowY: 1.3, handX: -5, handY: 2.8 }, { elbowX: 5, elbowY: 1.6, handX: 4.2, handY: 3.35 }],
    raised: [{ elbowX: -6.25, elbowY: -2.9, handX: -5.4, handY: -4.15 }, { elbowX: 6.1, elbowY: -3.05, handX: 5.25, handY: -4.65 }],
    rise: 0,
  },
  flag: {
    lowered: [FLAG_REST, { elbowX: 5.4, elbowY: -1.26, handX: 6.05, handY: -3.6 }],
    raised: [FLAG_REST, { elbowX: 4.79, elbowY: -3.3, handX: 4.99, handY: -6.17 }],
    rise: .28,
  },
}

const SHIRT_OUTLINE = 'M-4.1 -.32 Q-3.28 -2.32 0 -1.7 Q3.75 -2.16 4.36 -.33 Q4.56 1.34 3.25 3.78 Q0 4.77 -3.1 3.5 Q-4.7 1.79 -4.1 -.32Z'
const JERSEY_STRIPE = 'M-3.35 1.34 Q0 2.08 3.57 1.34 L3.22 2.67 Q0 3.42 -3.19 2.68Z'
const SHIRT_SEAMS = 'M-3.34 .66 Q-2.91 1.8 -2.57 2.55 M2.62 2.6 Q3.15 1.6 3.39 .7'
const HAIR_PART = 'M-1.96 -2.57 Q-1.87 -3.98 -.48 -4.24'
const FLAGPOLE = 'M0 1.3 L0 -7.45'
const ARM_PROFILE = {
  shoulder: { x: 3.3, y: .55 }, cuff: { x: 3.67, y: .35, rx: 1.65, ry: 1.38 }, handCurve: .56, handTop: .1,
}
const HEAD_PROFILE = { capRadius: 2.58, hairRadius: 2.51 }
const FLAG = {
  restingAngle: -.15, swayAngle: .24,
  trail: { x: 6.72, y: -5.91, lift: 1.92, fold: 1.22 },
  hem: { upperY: -8.2, upperFlex: 1.13, lowerY: -4.01, lowerFlex: 1.32 },
  stripe: { y: -6.27, flex: .62, end: .47 },
}
const CHEER = { stagger: 1.97, midpoint: .5, armLag: .57 }
const CAST_SHADOW = { x: 4.4, y: 5.1, rx: 9.8, ry: 7.2, alpha: .43 }
const CONTACT_SHADOW = { x: .87, y: 8.6, rx: 8.1, ry: 3.24, alpha: .52 }

// Load, launch, apex and land. Torso compression reads as a knee bend on the ground.
const CHEER_JUMP = [
  { elevation: 0, torso: .56, arms: .59 },
  { elevation: 2.25, torso: -.1, arms: 1 },
  { elevation: 3.6, torso: 0, arms: .96 },
  { elevation: 0, torso: .31, arms: .46 },
] as const

function crowdJumpPose(frame: number, phaseOffset: number) {
  return CHEER_JUMP[(frame + phaseOffset) % ZONE_ANIMATION_FRAMES] ?? CHEER_JUMP[0]
}

function fanFootwear(ctx: CanvasRenderingContext2D, night: boolean): void {
  const denim = flatArtColor('#414958', night)
  const trainers = flatArtColor('#c0b9a6', night)
  fillArtEllipse(ctx, { x: -2.3, y: 3.9, rx: 1.51, ry: 2.65 }, denim)
  fillArtEllipse(ctx, { x: 2.6, y: 4.4, rx: 1.58, ry: 2.59 }, denim)
  fillArtEllipse(ctx, { x: -2.58, y: 5.08, rx: 1.03, ry: .94 }, trainers)
  fillArtEllipse(ctx, { x: 2.65, y: 5.93, rx: 1.09, ry: 1.05 }, trainers)
}

function animatedArm(lowered: Arm, raised: Arm, lift: number): Arm {
  return {
    elbowX: lowered.elbowX + (raised.elbowX - lowered.elbowX) * lift,
    elbowY: lowered.elbowY + (raised.elbowY - lowered.elbowY) * lift,
    handX: lowered.handX + (raised.handX - lowered.handX) * lift,
    handY: lowered.handY + (raised.handY - lowered.handY) * lift,
  }
}

function fanArm(ctx: CanvasRenderingContext2D, arm: Arm, fan: Fan, night: boolean): void {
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
  ctx.quadraticCurveTo(handX + side * handCurve, handY + 1, handX, handY)
  ctx.stroke()
  ctx.strokeStyle = flatArtColor(fan.skin, night)
  ctx.lineWidth = 1.8
  ctx.stroke()
  const sleeve = { ...cuff, x: side * cuff.x }
  fillArtEllipse(ctx, sleeve, reliefFill(ctx, sleeve, { albedo: fan.shirt, finish: 'cloth' }, night))
  fillArtEllipse(ctx, { x: handX, y: handY - handTop, rx: 1.02, ry: 1.19 }, flatArtColor(fan.skin, night))
}

function fanTorso(ctx: CanvasRenderingContext2D, fan: Fan, night: boolean): void {
  const shoulders = { x: .1, y: .85, rx: 4.35, ry: 3.23 }
  const outline = new Path2D(SHIRT_OUTLINE)
  ctx.fillStyle = reliefFill(ctx, shoulders, { albedo: fan.shirt, finish: 'cloth' }, night)
  ctx.fill(outline)
  ctx.fillStyle = flatArtColor(fan.trim, night)
  ctx.fill(new Path2D(JERSEY_STRIPE))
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

function crewFlag(ctx: CanvasRenderingContext2D, hand: Arm, albedo: string, flutter: number, night: boolean): void {
  const { hem, stripe, trail } = FLAG
  ctx.save()
  ctx.translate(hand.handX, hand.handY)
  ctx.rotate(FLAG.restingAngle + flutter * FLAG.swayAngle)
  ctx.strokeStyle = flatArtColor('#b8b59f', night)
  ctx.lineWidth = .62
  ctx.stroke(new Path2D(FLAGPOLE))
  const flag = { x: 3.11, y: -5.15, rx: 3.3, ry: 2.25 }
  ctx.fillStyle = reliefFill(ctx, flag, { albedo, finish: 'cloth' }, night)
  const tipX = trail.x - Math.abs(flutter) * trail.fold
  const tipY = trail.y + flutter * trail.lift
  const cloth = new Path2D(`M0 -7.45 Q3 ${hem.upperY + flutter * hem.upperFlex} ${tipX} ${tipY}
    Q2.74 ${hem.lowerY + flutter * hem.lowerFlex} 0 -3.52Z`)
  ctx.fill(cloth)
  ctx.strokeStyle = flatArtColor('#e7dcbc', night)
  ctx.lineWidth = .92
  ctx.stroke(new Path2D(`M1.24 -6.2 Q3.45 ${stripe.y + flutter * stripe.flex} ${tipX - 1} ${tipY + stripe.end}`))
  ctx.restore()
}

function fanMotion(pose: Pose, frame: number, index: number) {
  if (pose === 'cheer') {
    const { elevation, torso, arms } = crowdJumpPose(frame, index)
    return { elevation: elevation * FAN_SIZE_SCALE, torso, rightLift: arms, leftLift: arms, flutter: 0 }
  }
  const phase = frame * TAU / ZONE_ANIMATION_FRAMES + index * CHEER.stagger
  const rightLift = (1 + Math.sin(phase)) * CHEER.midpoint
  const leftLift = (1 + Math.sin(phase + CHEER.armLag)) * CHEER.midpoint
  return { elevation: 0, torso: -MOTION[pose].rise * rightLift, rightLift, leftLift, flutter: Math.cos(phase) }
}

function paintFan(ctx: CanvasRenderingContext2D, fan: Fan, frame: number, index: number, night: boolean): void {
  const { lowered, raised = lowered } = MOTION[fan.pose]
  const { elevation, torso, leftLift, rightLift, flutter } = fanMotion(fan.pose, frame, index)
  const left = animatedArm(lowered[0], raised[0], leftLift)
  const right = animatedArm(lowered[1], raised[1], rightLift)
  ctx.save()
  // Both feet rise along the same axis even when the fan is turned.
  ctx.translate(fan.x, fan.y - elevation)
  ctx.rotate(fan.turn)
  ctx.scale(fan.size, fan.size)
  fanFootwear(ctx, night)
  ctx.translate(0, torso)
  fanArm(ctx, left, fan, night)
  fanArm(ctx, right, fan, night)
  fanTorso(ctx, fan, night)
  fanHead(ctx, fan, night)
  if (fan.pose === 'flag') crewFlag(ctx, right, fan.pennant, flutter, night)
  ctx.restore()
}

const RAIL_SEGMENTS = [
  { left: -43, right: 45, y: -37, tilt: .81 },
  { left: -44, right: 43, y: -36.2, tilt: -.9 },
  { left: -43, right: 44, y: -36.8, tilt: .9 },
  { left: -45, right: 44, y: -37, tilt: .65 },
] as const
const SAFETY_TAPE = { lowerEdge: .9, stripeLength: 4 }
const RAIL_POSTS = { left: 0, near: .34, far: .66, right: 1 }
const RAIL_POST_CENTER = .48

const PENNANT_ALTERNATION = 2
const PENNANTS = { rise: 3, count: 9, width: .39, sag: 2.5, hem: 7, flip: 1.2 }
const FLAG_COLORS = ['#f15b39', '#38b9d6', '#9752ba', '#f6af35'] as const

// Fit each pennant to the barrier's pitch. Its tip hangs over the crowd side,
// leaving the road-facing border and the existing four-pose crop clear.
function barrierPennants(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const { count, width, hem, flip, sag, rise } = PENNANTS
  const { left, right, y, tilt } = RAIL_SEGMENTS[variant] ?? RAIL_SEGMENTS[0]
  const pitch = (right - left) / count
  const team = FLAG_COLORS[variant] ?? FLAG_COLORS[0]
  raisedCutout(ctx, rise, night, () => {
    for (let i = 0; i < count; i++) {
      const t = (i + RAIL_POST_CENTER) / count
      const x = left + (right - left) * t
      const top = y + t * tilt
      const drop = hem + sag * Math.sin(t * Math.PI)
      const fabric = { x, y: top, rx: pitch * width, ry: drop }
      const albedo = i % PENNANT_ALTERNATION ? team : '#fff1c4'
      fillArtPolygon(ctx, [{ x: x - fabric.rx, y: top }, { x: x + fabric.rx, y: top }, { x: x + flip, y: top + drop }],
        reliefFill(ctx, fabric, { albedo, finish: 'cloth' }, night))
    }
  })
}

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

// Use the same proportions and overhead silhouettes as trackside spectators.
// Each shopper is part of a static lot, without the track barrier or animation.
const SHOPPER_SCALE = .72
export function drawShopper(ctx: CanvasRenderingContext2D, position: Pick<Place, 'x' | 'y' | 'turn'>, variant: number, night: boolean): void {
  const person = HEADS[variant] ?? HEADS[0]
  const wardrobe = WARDROBES[variant] ?? WARDROBES[0]
  ctx.save()
  ctx.translate(position.x, position.y)
  ctx.scale(SHOPPER_SCALE, SHOPPER_SCALE)
  softArtShadow(ctx, CAST_SHADOW, night, CAST_SHADOW.alpha)
  paintFan(ctx, {
    ...person, turn: position.turn, x: 0, y: 0, pose: 'lean', size: person.size * FAN_SIZE_SCALE,
    shirt: wardrobe.shirts[0], trim: wardrobe.trim, pennant: wardrobe.pennant,
  }, 0, variant, night)
  ctx.restore()
}

export function drawZoneCrowd(ctx: CanvasRenderingContext2D, variant: number, frame: number, night: boolean): void {
  drawFanShadows(ctx, variant, night)
  drawCheeringFans(ctx, variant, frame, night)
  barrierPennants(ctx, variant, night)
  crowdBarrier(ctx, variant, night)
}

function drawFanShadows(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  for (const fan of crowdFans(variant)) {
    softArtShadow(ctx, { ...CAST_SHADOW, x: fan.x + CAST_SHADOW.x, y: fan.y + CAST_SHADOW.y }, night, CAST_SHADOW.alpha)
    softArtShadow(ctx, { ...CONTACT_SHADOW, x: fan.x + CONTACT_SHADOW.x, y: fan.y + CONTACT_SHADOW.y }, night, CONTACT_SHADOW.alpha)
  }
}

export function drawFanRail(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  drawFanShadows(ctx, variant, night)
  crowdBarrier(ctx, variant, night)
}

export function drawCheeringFans(ctx: CanvasRenderingContext2D, variant: number, frame: number, night: boolean): void {
  for (const [index, fan] of crowdFans(variant).entries()) paintFan(ctx, fan, frame, index, night)
}

export function drawBunting(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  barrierPennants(ctx, variant, night)
}
