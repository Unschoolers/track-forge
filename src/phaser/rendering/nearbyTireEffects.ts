import type { WorldBounds } from '@/presentation/environments/groundTexture'
import type Phaser from 'phaser'
import { MAX_PLAYERS } from '@/application/multiplayer/controlProtocol'
import { NEARBY_TIRE_ACTIVITY } from '@/application/multiplayer/raceWire'
import type { NearbyVehiclePose } from '@/application/multiplayer/nearbyPoseSync'
import type { GraphicsQuality } from '@/application/ports/storage'
import type { Vector2 } from '@/domain/model'
import { rearTirePoint, type RaceParticle, type SkidMark } from '@/domain/race/effects'
import { drawRaceSkid, drawRaceParticle } from './raceEffectsRenderer'
import { playerTireColors, type PlayerTireColors } from './playerTireColors'

export interface NearbyEffectPose {
  readonly pose: NearbyVehiclePose
  readonly raised: boolean
}

export interface NearbySmokeBirth {
  readonly particle: RaceParticle
  readonly colors: PlayerTireColors | undefined
}

interface Mark {
  readonly skid: SkidMark
  readonly colors: PlayerTireColors | undefined
  readonly tick: number
}

interface Smoke extends NearbySmokeBirth {
  readonly tick: number
}

interface Anchor extends NearbyEffectPose {
  readonly sample: number
  readonly contact: readonly [Vector2, Vector2]
  readonly streakAt: number
  readonly smokeAt: number
}

interface DrawBudget {
  readonly viewport?: WorldBounds | undefined
  readonly raised: boolean
  readonly marks: number
  readonly smoke: number
}

const MAX_MARKS = 64
const MAX_SMOKE = 12
const MAX_GAP_MS = 180
const MAX_MARK_LENGTH = 34
const STREAK_INTERVAL = 55
const STREAK_LIFE = 1.45
const SMOKE_LIFE = .4
const TICK_RATE = 60
const SMOKE_INTERVALS = { high: 115, medium: 145, low: 230 } satisfies Record<GraphicsQuality, number>

function cappedPush<T>(entries: T[], entry: T, capacity: number) {
  if (entries.length === capacity) entries.shift()
  entries.push(entry)
}

function isSlot(slot: number | undefined): slot is number {
  return slot !== undefined && Number.isInteger(slot) && slot >= 0 && slot < MAX_PLAYERS
}

function canConnect(prior: Anchor | undefined, next: NearbyEffectPose, sample: number): prior is Anchor {
  if (!prior || sample - prior.sample > MAX_GAP_MS || prior.raised !== next.raised) return false
  const { pose } = next
  return prior.pose.recovery === pose.recovery && prior.pose.structureRunId === pose.structureRunId &&
    prior.pose.car === pose.car && Math.hypot(pose.x - prior.pose.x, pose.y - prior.pose.y) <= MAX_MARK_LENGTH
}

function visibleTail<T>(entries: readonly T[], capacity: number): number {
  return Math.max(0, entries.length - Math.max(0, capacity))
}

/** Presentation-only tire effects driven by accepted live samples, never by ghost or simulation state. */
export class NearbyTireEffects {
  private readonly lastSamples = new Map<number, number>()
  private readonly anchors = new Map<number, Anchor>()
  private readonly marks: Mark[] = []
  private readonly smoke: Smoke[] = []
  private readonly births: NearbySmokeBirth[] = []
  private readonly activeSlots = new Set<number>()
  private readonly smokeInterval: number
  private tick = 0
  private nextEmission = 0

  constructor(quality: GraphicsQuality, reducedMotion = false) {
    this.smokeInterval = SMOKE_INTERVALS[reducedMotion ? 'low' : quality]
  }

  advance(frames: readonly NearbyEffectPose[], tick: number, running: boolean): readonly NearbySmokeBirth[] {
    if (tick < this.tick) this.reset()
    this.tick = tick
    this.births.length = 0
    this.activeSlots.clear()
    if (running) for (const frame of frames) this.record(frame)
    for (const slot of this.anchors.keys()) if (!this.activeSlots.has(slot)) this.anchors.delete(slot)
    this.expire()
    return this.births
  }

  breakContinuity(): void { this.anchors.clear() }

  draw(graphics: Phaser.GameObjects.Graphics, budget: DrawBudget): void {
    this.drawMarks(graphics, budget)
    this.drawSmoke(graphics, budget)
  }

  private record(frame: NearbyEffectPose): void {
    const { pose } = frame
    const { slot, sampleTimeMs, tireActivity } = pose
    if (!isSlot(slot)) return
    if (sampleTimeMs === undefined || tireActivity === undefined || !tireActivity) {
      this.anchors.delete(slot)
      if (sampleTimeMs !== undefined && sampleTimeMs > (this.lastSamples.get(slot) ?? -1)) this.lastSamples.set(slot, sampleTimeMs)
      return
    }
    this.activeSlots.add(slot)
    if (sampleTimeMs <= (this.lastSamples.get(slot) ?? -1)) return
    this.lastSamples.set(slot, sampleTimeMs)
    const prior = this.anchors.get(slot)
    const connected = canConnect(prior, frame, sampleTimeMs)
    const contact = [rearTirePoint(pose, -1), rearTirePoint(pose, 1)] as const
    const colors = pose.nearbyAppearance ? playerTireColors(`nearby:${slot}`, pose.nearbyAppearance) : undefined
    const streakAt = !connected || this.tryStreak(prior, contact, pose, colors) ? sampleTimeMs : prior.streakAt
    const smokeAt = !connected || this.trySmoke(prior, contact, frame, colors) ? sampleTimeMs : prior.smokeAt
    const anchorContact = connected && streakAt !== sampleTimeMs ? prior.contact : contact
    this.anchors.set(slot, { ...frame, sample: sampleTimeMs, contact: anchorContact, streakAt, smokeAt })
  }

  private tryStreak(prior: Anchor, contact: Anchor['contact'], pose: NearbyVehiclePose, colors: PlayerTireColors | undefined): boolean {
    if (!(Number(pose.tireActivity) & NEARBY_TIRE_ACTIVITY.streaks)) return true
    if (!(Number(prior.pose.tireActivity) & NEARBY_TIRE_ACTIVITY.streaks)) return true
    if (Number(pose.sampleTimeMs) - prior.streakAt < STREAK_INTERVAL) return false
    for (const index of [0, 1] as const) {
      const start = prior.contact[index], end = contact[index]
      const length = Math.hypot(end.x - start.x, end.y - start.y)
      if (length < 1 || length > MAX_MARK_LENGTH) continue
      const skid: SkidMark = { start, end, life: STREAK_LIFE, maxLife: STREAK_LIFE, width: 1.2, street: true,
        ...(colors ? { vehicleId: colors.vehicleId } : {}), ...(prior.raised ? { raised: true } : {}) }
      cappedPush(this.marks, { skid, colors, tick: this.tick }, MAX_MARKS)
    }
    return true
  }

  private trySmoke(prior: Anchor, contact: Anchor['contact'], frame: NearbyEffectPose, colors: PlayerTireColors | undefined): boolean {
    const { pose, raised } = frame
    if (!(Number(pose.tireActivity) & NEARBY_TIRE_ACTIVITY.smoke)) return false
    const time = Number(pose.sampleTimeMs)
    if (time - prior.smokeAt < this.smokeInterval) return false
    const dt = (time - prior.sample) / 1000
    const emissionId = ++this.nextEmission
    const origin = contact[emissionId % 2] ?? contact[0]
    const particle: RaceParticle = { ...origin, kind: 'tire-smoke', emissionId,
      vx: (prior.pose.x - pose.x) / dt * .12, vy: (prior.pose.y - pose.y) / dt * .12,
      life: SMOKE_LIFE, maxLife: SMOKE_LIFE, size: 2.35,
      ...(colors ? { vehicleId: colors.vehicleId } : {}), ...(raised ? { raised: true } : {}) }
    const birth = { particle, colors }
    this.births.push(birth)
    cappedPush(this.smoke, { ...birth, tick: this.tick }, MAX_SMOKE)
    return true
  }

  private drawMarks(graphics: Phaser.GameObjects.Graphics, { raised, marks, viewport }: DrawBudget): void {
    for (let i = visibleTail(this.marks, marks); i < this.marks.length; i++) {
      const entry = this.marks[i]
      if (!entry || Boolean(entry.skid.raised) !== raised) continue
      const life = STREAK_LIFE - (this.tick - entry.tick) / TICK_RATE
      drawRaceSkid(graphics, { ...entry.skid, life }, entry.colors, viewport)
    }
  }

  private drawSmoke(graphics: Phaser.GameObjects.Graphics, { raised, smoke }: DrawBudget): void {
    for (let i = visibleTail(this.smoke, smoke); i < this.smoke.length; i++) {
      const entry = this.smoke[i]
      if (!entry || Boolean(entry.particle.raised) !== raised) continue
      const elapsed = (this.tick - entry.tick) / TICK_RATE
      const { particle } = entry
      drawRaceParticle(graphics, { ...particle, x: particle.x + particle.vx * elapsed,
        y: particle.y + particle.vy * elapsed, life: SMOKE_LIFE - elapsed }, false, entry.colors)
    }
  }

  private expire(): void {
    while (this.marks[0] && (this.tick - this.marks[0].tick) / TICK_RATE >= STREAK_LIFE) this.marks.shift()
    while (this.smoke[0] && (this.tick - this.smoke[0].tick) / TICK_RATE >= SMOKE_LIFE) this.smoke.shift()
  }

  private reset(): void {
    this.lastSamples.clear()
    this.anchors.clear()
    this.marks.length = 0
    this.smoke.length = 0
  }
}
