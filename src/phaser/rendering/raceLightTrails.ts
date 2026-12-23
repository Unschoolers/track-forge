import type Phaser from 'phaser'
import { MAX_PLAYERS } from '@/application/multiplayer/controlProtocol'
import type { GraphicsQuality } from '@/application/ports/storage'
import type { CarId, Vector2 } from '@/domain/model'
import { PAINT_COLORS, type PaintColor } from '@/domain/progression/paintColors'
import type { VehicleSkinId } from '@/domain/progression/vehicleSkins'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import type { NearbyEffectPose } from './nearbyTireEffects'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import { elevationVisualScale, isVehicleAboveStructures, transformVehicleLights, vehicleScaleOnPath } from './vehicleRenderer'
import type { VehicleSpriteRenderer } from './vehicleSpriteRenderer'

const LOCAL_SLOT = -1
const MAX_SEGMENT_DISTANCE = 34
const MIN_MOVEMENT = .3
const MIN_PLAYER_SPEED = 8
const TRAIL_DEPTH_OFFSET = .18
const TRAIL_STYLE = {
  halo: { width: 5.5, opacity: .22 },
  color: { width: 2.9, opacity: .94 },
  core: { width: .85, opacity: .87, tint: 0xf5fbff },
} as const
const TRAIL_QUALITY = {
  high: { sampleTicks: 2, lifeTicks: 28, points: 15, halo: true },
  medium: { sampleTicks: 3, lifeTicks: 24, points: 9, halo: true },
  low: { sampleTicks: 4, lifeTicks: 20, points: 6, halo: false },
} as const

type TrailQuality = typeof TRAIL_QUALITY[GraphicsQuality]
type LampPair = readonly [Vector2, Vector2]

export interface LightTrailFrame {
  readonly slot: number
  readonly pose: Vector2 & { readonly angle: number; readonly car: CarId; readonly structureRunId: string | null }
  readonly scale: Vector2
  readonly skin?: VehicleSkinId | undefined
  readonly color: PaintColor
  readonly raised: boolean
  readonly recovery: number | undefined
  readonly moving?: boolean | undefined
}

interface TrailPoint {
  readonly tick: number
  readonly center: Vector2
  readonly lamps: LampPair
}

interface TrailRibbon {
  frame: LightTrailFrame
  readonly points: TrailPoint[]
  tip: TrailPoint | undefined
  readonly tint: number
}

function distance(a: Vector2, b: Vector2): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function validSlot(slot: number): boolean {
  return slot === LOCAL_SLOT || (Number.isInteger(slot) && slot >= 0 && slot < MAX_PLAYERS)
}

function canConnect(previous: LightTrailFrame, next: LightTrailFrame): boolean {
  return previous.raised === next.raised && previous.pose.structureRunId === next.pose.structureRunId &&
    previous.pose.car === next.pose.car && previous.skin === next.skin && previous.color === next.color &&
    previous.recovery === next.recovery && distance(previous.pose, next.pose) <= MAX_SEGMENT_DISTANCE
}

function sample(frame: LightTrailFrame, tick: number): TrailPoint {
  return { tick, center: frame.pose, lamps: transformVehicleLights(frame.pose.car, frame.pose, false, frame.scale, frame.skin).taillights }
}

function strokePair(graphics: Phaser.GameObjects.Graphics, start: LampPair, end: LampPair): void {
  graphics.lineBetween(start[0].x, start[0].y, end[0].x, end[0].y)
  graphics.lineBetween(start[1].x, start[1].y, end[1].x, end[1].y)
}

/** Bounded presentation history, shared by the local player and solid Nearby racers. */
export class LightTrailHistory {
  private readonly ribbons = new Map<number, TrailRibbon>()
  private readonly activeSlots = new Set<number>()
  private readonly quality: TrailQuality
  private tick = 0
  private running = false

  constructor(quality: GraphicsQuality) {
    this.quality = TRAIL_QUALITY[quality]
  }

  advance(frames: readonly LightTrailFrame[], tick: number, running: boolean): void {
    if (tick < this.tick || (running && !this.running)) this.clear()
    this.tick = tick
    this.running = running
    if (!running) return
    this.activeSlots.clear()
    for (const frame of frames) this.record(frame)
    for (const slot of this.ribbons.keys()) if (!this.activeSlots.has(slot)) this.ribbons.delete(slot)
  }

  clear(): void {
    this.ribbons.clear()
  }

  private record(frame: LightTrailFrame): void {
    if (!validSlot(frame.slot)) return
    this.activeSlots.add(frame.slot)
    let ribbon = this.ribbons.get(frame.slot)
    if (!ribbon || !canConnect(ribbon.frame, frame)) {
      ribbon = { frame, points: [sample(frame, this.tick)], tip: undefined,
        tint: Number.parseInt(PAINT_COLORS[frame.color].swatch.slice(1), 16) }
      this.ribbons.set(frame.slot, ribbon)
      return
    }
    ribbon.frame = frame
    while (ribbon.points[0] && this.tick - ribbon.points[0].tick >= this.quality.lifeTicks) ribbon.points.shift()
    const last = ribbon.points.at(-1)
    ribbon.tip = undefined
    if (!last) {
      ribbon.points.push(sample(frame, this.tick))
      return
    }
    // Movement (not throttle/steering or remote activity bits) controls emission.
    if (frame.moving === false || distance(last.center, frame.pose) < MIN_MOVEMENT) return
    const point = sample(frame, this.tick)
    if (this.tick - last.tick < this.quality.sampleTicks) {
      ribbon.tip = point
      return
    }
    if (ribbon.points.length >= this.quality.points) ribbon.points.shift()
    ribbon.points.push(point)
  }

  draw(lower: Phaser.GameObjects.Graphics, upper: Phaser.GameObjects.Graphics): void {
    for (const ribbon of this.ribbons.values()) {
      const graphics = ribbon.frame.raised ? upper : lower
      let previous: TrailPoint | undefined
      for (const point of ribbon.points) {
        if (previous) this.drawSegment(graphics, previous, point, ribbon.tint)
        previous = point
      }
      if (previous && ribbon.tip) this.drawSegment(graphics, previous, ribbon.tip, ribbon.tint)
    }
  }

  private drawSegment(graphics: Phaser.GameObjects.Graphics, from: TrailPoint, to: TrailPoint, tint: number): void {
    const fade = Math.max(0, 1 - (this.tick - from.tick) / this.quality.lifeTicks)
    if (!fade) return
    // Normal blending preserves dark swatches on bright tracks; the luminous
    // core keeps the same selected color legible on dark asphalt and at night.
    if (this.quality.halo) {
      graphics.lineStyle(TRAIL_STYLE.halo.width, tint, fade * TRAIL_STYLE.halo.opacity)
      strokePair(graphics, from.lamps, to.lamps)
    }
    graphics.lineStyle(TRAIL_STYLE.color.width, tint, fade * TRAIL_STYLE.color.opacity)
    strokePair(graphics, from.lamps, to.lamps)
    graphics.lineStyle(TRAIL_STYLE.core.width, TRAIL_STYLE.core.tint, fade * TRAIL_STYLE.core.opacity)
    strokePair(graphics, from.lamps, to.lamps)
  }
}

interface RaceTrailPresentation {
  readonly race: RaceState
  readonly player: RaceVehicle | undefined
  readonly nearby: readonly NearbyEffectPose[]
  readonly artwork: VehicleSpriteRenderer | undefined
  readonly playerRecovery: number | undefined
}

function playerFrame({ race, player, artwork, playerRecovery }: RaceTrailPresentation, color: PaintColor): LightTrailFrame | undefined {
  if (!player) return undefined
  return { slot: LOCAL_SLOT, pose: player, scale: vehicleScaleOnPath(player, race.path),
    skin: artwork?.playerSkinId, color, raised: isVehicleAboveStructures(player, race.path),
    recovery: playerRecovery, moving: Math.abs(player.speed) >= MIN_PLAYER_SPEED }
}

function nearbyFrame({ pose, raised }: NearbyEffectPose, artwork: VehicleSpriteRenderer | undefined): LightTrailFrame | undefined {
  const color = pose.nearbyAppearance?.lightTrails
  // The existing accepted-sample metadata expires when peer traffic goes stale;
  // do not leave a predicted/held or disconnected car emitting indefinitely.
  if (!color || pose.slot === undefined || pose.sampleTimeMs === undefined || pose.recovery === undefined) return undefined
  const scale = elevationVisualScale(pose.z)
  return { slot: pose.slot, pose, scale: { x: scale, y: scale }, skin: artwork?.nearbySkinId(pose.car, pose.slot, pose.skin),
    color, raised, recovery: pose.recovery }
}

/** Two lazily allocated Graphics objects; no lights, particles, or shaders per car. */
export class RaceLightTrails {
  private readonly history: LightTrailHistory
  private layers: readonly [Phaser.GameObjects.Graphics, Phaser.GameObjects.Graphics] | undefined
  private readonly frames: LightTrailFrame[] = []

  constructor(private readonly scene: Phaser.Scene, quality: GraphicsQuality, private readonly color: PaintColor | undefined) {
    this.history = new LightTrailHistory(quality)
  }

  render(presentation: RaceTrailPresentation): void {
    const { race, nearby, artwork } = presentation
    this.frames.length = 0
    if (race.phase !== 'running') this.history.clear()
    else if (!race.paused) {
      const player = this.color && playerFrame(presentation, this.color)
      if (player) this.frames.push(player)
      for (const frame of nearby) {
        const remote = nearbyFrame(frame, artwork)
        if (remote) this.frames.push(remote)
      }
    }
    this.history.advance(this.frames, race.tick, race.phase === 'running' && !race.paused)
    if (!this.layers && this.frames.length) this.layers = [
      this.scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.lowerVehicle - TRAIL_DEPTH_OFFSET),
      this.scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.upperVehicle - TRAIL_DEPTH_OFFSET),
    ]
    if (!this.layers) return
    const [lower, upper] = this.layers
    lower.clear()
    upper.clear()
    this.history.draw(lower, upper)
  }

  breakContinuity(): void { this.history.clear() }

  destroy(): void {
    for (const layer of this.layers ?? []) layer.destroy()
    this.layers = undefined
    this.history.clear()
  }
}
