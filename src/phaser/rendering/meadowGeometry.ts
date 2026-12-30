import { TAU } from '@/domain/config'
import type { Vector2 } from '@/domain/geometry/vector2'
import type { MeadowPlan } from '@/presentation/environments/meadow/meadowAtlas'
import { orchardAngle, type MeadowMotion, type Panel } from '@/presentation/environments/meadow/meadowPanels'
import { ANIMATION_FRAME_MS } from '@/presentation/environments/zoneMotion'
import type { ZoneItem } from '@/presentation/environments/zoneItem'
import { ProjectedGeometry } from './projectedGeometry'

const RIGHT_TOP = 2
const RIGHT_BOTTOM = 3
const UNIT = 100
const HALF = .5
const NEAR = .72
const REACH = .76
const WALL = { span: 54, min: .16 }
const PERIOD = { wind: 3700, tide: 4700, sails: 5600, glow: 2200, glide: 7400, hover: 3900, banner: 1650 }
const SWAY = { branch: .046, drift: 1.7, reeds: 4.1, bob: 1.6, cloth: 1.4 }
const ORBIT = { range: 35, pond: 26, stride: 1.7, dim: .67, pulse: .33, roam: 6, flit: 4 }
const POSE_MS: Partial<Record<MeadowMotion, number>> = { graze: 390, crowd: ANIMATION_FRAME_MS, smoke: 127, glide: 250, hover: 125 }
interface Part extends Panel { starts: number[]; halfW: number; halfH: number; interval: number }

function frameStart(part: Part, phase: number, time: number): number {
  const { starts, interval } = part
  const index = interval ? (Math.floor(time / interval) + Math.floor(phase * starts.length)) % starts.length : 0
  const start = starts[index]
  if (start === undefined) throw new Error('Missing Meadow pose')
  return start
}

export class MeadowGeometry extends ProjectedGeometry {
  readonly x: number
  readonly y: number
  readonly scale: number
  private readonly cos: number
  private readonly sin: number
  private readonly phase: number
  private readonly radiusSq: number
  private readonly reach: number
  private readonly parts: Part[]
  private readonly lift: number
  private readonly turn: number

  constructor(item: ZoneItem, plan: MeadowPlan) {
    super()
    const { x, y, size, angle, phase } = item
    this.x = x
    this.y = y
    this.cos = Math.cos(angle)
    this.sin = Math.sin(angle)
    this.phase = phase
    this.turn = orchardAngle(item)
    this.scale = size / UNIT
    this.radiusSq = size * NEAR * size * NEAR
    this.reach = size * REACH * (Math.abs(this.cos) + Math.abs(this.sin))
    this.lift = plan.walls ? plan.panels[0]?.lift ?? 0 : 0
    if (plan.walls) this.buildWalls(plan.walls)
    this.parts = plan.panels.map(({ frames, ...panel }) => ({
      ...panel, interval: (panel.motion && POSE_MS[panel.motion]) ?? 0, halfW: panel.w * HALF, halfH: panel.h * HALF, starts: frames.map(frame => this.quad(frame)),
    }))
  }

  private buildWalls(skin: NonNullable<MeadowPlan['walls']>): void {
    for (const { x, y, width, height } of skin.blocks) {
      const a = { x, y }, b = { x: x + width, y }, c = { x: x + width, y: y + height }, d = { x, y: y + height }
      this.wall(a, b, skin)
      this.wall(b, c, skin)
      this.wall(c, d, skin)
      this.wall(d, a, skin)
    }
  }

  private wall(a: Vector2, b: Vector2, skin: NonNullable<MeadowPlan['walls']>): void {
    const x = b.x - a.x, y = b.y - a.y
    const material = y * this.cos + x * this.sin > x * this.cos - y * this.sin ? skin.shadow : skin.sun
    const coverage = Math.min(1, Math.max(WALL.min, Math.hypot(x, y) / WALL.span))
    this.addFace(a, b, { ...material, w: coverage * material.w })
  }

  footprint() {
    const { x, y, reach } = this
    return { left: x - reach, right: x + reach, top: y - reach, bottom: y + reach }
  }

  private cycle(time: number, period: number): number {
    return TAU * (time / period + this.phase)
  }

  private flight(part: Part, x: number, y: number, time: number): void {
    const start = frameStart(part, this.phase, time)
    const hovering = part.motion === 'hover'
    const angle = this.cycle(time, hovering ? PERIOD.hover : PERIOD.glide)
    const c = Math.cos(angle), s = Math.sin(angle)
    const radius = hovering ? ORBIT.pond + ORBIT.roam * Math.sin(angle * ORBIT.stride) : ORBIT.range
    const px = x + radius * c, py = y + radius * s
    // Beak faces local -Y. The forward vector follows the tangent of the orbit.
    const a = -c * part.halfW, b = -s * part.halfW, u = s * part.halfH, v = -c * part.halfH
    this.point(start, 0, px - a - u, py - b - v)
    this.point(start, 1, px - a + u, py - b + v)
    this.point(start, RIGHT_TOP, px + a - u, py + b - v)
    this.point(start, RIGHT_BOTTOM, px + a + u, py + b + v)
    this.show(start)
  }

  private pose(part: Part, x: number, y: number, time: number): void {
    const { motion, halfW, halfH } = part
    if (motion === 'hover' || motion === 'glide') {
      this.flight(part, x, y, time)
      return
    }
    const start = frameStart(part, this.phase, time)
    if (motion === 'glow') {
      const t = this.cycle(time, PERIOD.glow)
      this.panel(start, x + ORBIT.roam * Math.sin(t), y + ORBIT.flit * Math.cos(t), halfW * (ORBIT.dim + ORBIT.pulse * Math.sin(t)))
      return
    }
    if (motion === 'wind') {
      const breeze = Math.sin(this.cycle(time, PERIOD.wind))
      const turn = this.turn + SWAY.branch * breeze
      const c = Math.cos(turn), s = Math.sin(turn)
      const cx = x - part.x + part.x * c - part.y * s + SWAY.drift * breeze
      const cy = y - part.y + part.x * s + part.y * c
      this.rotatedPanel(start, cx, cy, halfW * c, halfW * s)
      return
    }
    if (motion === 'mill') {
      const angle = this.cycle(time, PERIOD.sails)
      this.rotatedPanel(start, x, y, halfW * Math.cos(angle), halfW * Math.sin(angle))
      return
    }
    if (motion === 'bunting') y += SWAY.cloth * Math.sin(this.cycle(time, PERIOD.banner))
    if (motion === 'reeds') x += SWAY.reeds * Math.sin(this.cycle(time, PERIOD.wind))
    if (motion === 'drift') {
      const wave = this.cycle(time, PERIOD.tide)
      x += SWAY.drift * Math.cos(wave)
      y += SWAY.bob * Math.sin(wave)
    }
    this.panel(start, x, y, halfW, halfH)
  }

  project(cameraX: number, cameraY: number, time: number): void {
    const x = this.x - cameraX, y = this.y - cameraY
    const ratio = 1 / Math.sqrt(x * x + y * y + this.radiusSq)
    const dx = (x * this.cos + y * this.sin) * ratio
    const dy = (y * this.cos - x * this.sin) * ratio
    this.begin()
    if (this.lift) this.sides(dx * this.lift, dy * this.lift)
    for (const part of this.parts) this.pose(part, part.x + dx * part.lift, part.y + dy * part.lift, time)
    this.finish()
  }
}
