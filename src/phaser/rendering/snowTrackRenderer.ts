import type Phaser from 'phaser'
import type { GraphicsQuality } from '@/application/ports/storage'
import type { RaceVehicle } from '@/domain/race/raceState'
import type { Vector2 } from '@/domain/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { SNOW_TRACK_CHUNK_SIZE as SIZE, SnowTrailSampler, snowTrailChunks, type SnowTrailSegment, type TrackVehicle } from '@/presentation/snowTrails'
import { TIRE_TRAIL_PROFILES, tireMaterial, type TireMaterial, type TireTrailProfile } from '@/presentation/tireTrailMaterials'
import { buildRoadRibbonQuads, type RoadRibbonQuad } from '@/presentation/environments/roadRibbonQuads'
import { inRoadQuad } from '@/presentation/stormPuddles'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { DAY_SNOW_THEMES, NIGHT_SNOW_THEMES } from '@/presentation/environments/daySnowMaterials'
import { raceTileVisibility } from './raceTileVisibility'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import { createSnowTrackSurface, prepareSnowTrackSurfaces, SNOW_TRACK_POOL_LIMIT, type SnowTrackSurface } from './snowTrackSurface'

const UPLOAD_INTERVAL = 1 / 15
const UPLOAD_BUDGET = 4
const DAY_SNOW_GROOVE = { width: 1.30, strength: 1.65 }
const NIGHT_SNOW_GROOVE = { width: 1.16, strength: 1.90 }
const SNOW_GROOVE_DEPTH = WORLD_RENDER_DEPTH.road + .36

function snowGrooveProfile(environment: TrackEnvironmentId, night: boolean): TireTrailProfile {
  if (!night) return { ...TIRE_TRAIL_PROFILES.snow, center: DAY_SNOW_THEMES[environment].trail, rimAlpha: .37 }
  const { trail, trailRim } = NIGHT_SNOW_THEMES[environment]
  return { ...TIRE_TRAIL_PROFILES.snow, center: trail, nightRim: trailRim, nightRimAlpha: .22 }
}
let nextRenderer = 0

interface Chunk {
  readonly surface: SnowTrackSurface
  readonly image: Phaser.GameObjects.Image
  readonly profile: TireTrailProfile
  ready: boolean
  touched: number
  faded: number
}

/** Bounded, world-space persistent tire marks. One image per occupied chunk,
 * never a sprite per stroke. Only dirty surfaces flush, at most 60/s. */
export class SnowTrackRenderer {
  private readonly prefix = `snow-tracks-${++nextRenderer}`
  private readonly sampler = new SnowTrailSampler()
  private readonly chunks = new Map<string, Chunk>()
  private readonly dirty = new Set<string>()
  private readonly activeIds = new Set<string>()
  private readonly pixels: number
  private readonly quads: readonly RoadRibbonQuad[]
  private clock = 0
  private uploadCarry = 0

  private readonly night: boolean
  private readonly roadCoverage: ((point: Vector2) => number) | undefined
  private readonly environment: TrackEnvironmentId
  private readonly wet: boolean
  private readonly snowProfile: TireTrailProfile

  constructor(private readonly scene: Phaser.Scene, private readonly geometry: TrackGeometry, quality: GraphicsQuality, { night, roadCoverage, environment = 'grass', wet = false }: {
    night: boolean
    roadCoverage: ((point: Vector2) => number) | undefined
    environment?: TrackEnvironmentId | undefined
    wet?: boolean | undefined
  }) {
    this.night = night
    this.roadCoverage = roadCoverage
    this.environment = environment
    this.wet = wet
    this.snowProfile = snowGrooveProfile(environment, night)
    this.pixels = quality === 'high' ? SIZE : SIZE / 2
    prepareSnowTrackSurfaces(scene, this.pixels)
    this.quads = buildRoadRibbonQuads(geometry.path, geometry.ribbon)
  }

  render(vehicles: readonly RaceVehicle[], deltaSeconds: number, rotation: number): void {
    const dt = Math.max(0, Math.min(.1, deltaSeconds))
    if (dt > 0) this.advance(vehicles, dt)
    if (!this.chunks.size) return
    // Visibility belongs to the painted road patch, independent of the car.
    const { scrollX, scrollY, width, height, zoom } = this.scene.cameras.main
    const inView = raceTileVisibility({
      centerX: scrollX + width / 2, centerY: scrollY + height / 2, width, height, zoom, rotation,
    }, SIZE)
    for (const { image, ready } of this.chunks.values()) {
      const visible = ready && inView(image.x, image.y)
      if (image.visible !== visible) image.setVisible(visible)
    }
  }

  private advance(vehicles: readonly RaceVehicle[], dt: number): void {
    this.clock += dt
    const currentIds = new Set(vehicles.map(vehicle => vehicle.id))
    for (const id of this.activeIds) if (!currentIds.has(id)) this.sampler.forget(id)
    this.activeIds.clear()
    for (const vehicle of vehicles) {
      this.activeIds.add(vehicle.id)
      for (const segment of this.sampler.sample(vehicle, this.accepts, dt)) this.paint(segment)
    }
    this.uploadCarry += dt
    if (this.uploadCarry >= UPLOAD_INTERVAL) {
      this.uploadCarry %= UPLOAD_INTERVAL
      this.flush()
    }
  }

  private readonly accepts = (point: Vector2, vehicle: TrackVehicle): TireMaterial | undefined => {
    if (this.geometry.path.terrainSurface.materialAt(point) === 'water') return undefined
    if (this.roadCoverage) {
      if (vehicle.currentSurface === 'ice') return undefined
      if (vehicle.currentSurface === 'grass' || this.roadCoverage(point) > .18) return 'snow'
    }
    return this.uncoveredMaterial(point, vehicle)
  }

  private uncoveredMaterial(point: Vector2, vehicle: TrackVehicle): TireMaterial | undefined {
    const road = this.localRoad(point, vehicle.pathIndex ?? 0)
    // Do not paint a ground-colored line over a nearby road or connect a
    // road mark across the verge when vehicle center contact has not changed yet.
    const surface = road?.surface ?? (vehicle.currentSurface === 'grass' ? 'grass' : undefined)
    return surface && tireMaterial(this.environment, surface, this.wet, Math.abs(vehicle.slip) >= 20 || vehicle.braking)
  }

  private localRoad(point: Vector2, pathIndex: number): RoadRibbonQuad | undefined {
    const count = this.quads.length
    if (!count) return undefined
    for (let offset = -4; offset <= 4; offset++) {
      const raw = Math.round(pathIndex) + offset
      const index = this.geometry.path.closed ? ((raw % count) + count) % count : raw
      const quad = this.quads[index]
      if (quad && inRoadQuad(point, quad)) return quad
    }
    return undefined
  }

  private paint(sample: SnowTrailSegment): void {
    const material = sample.material ?? 'snow'
    const groove = this.night ? NIGHT_SNOW_GROOVE : DAY_SNOW_GROOVE
    const segment = material === 'snow' ? {
      ...sample, width: sample.width * groove.width, strength: sample.strength * groove.strength,
    } : sample
    const profile = material === 'snow' ? this.snowProfile : TIRE_TRAIL_PROFILES[material]
    for (const cell of snowTrailChunks(segment)) {
      const key = `${this.prefix}:${material}:${cell.x}:${cell.y}`
      const chunk = this.chunks.get(key) ?? this.createChunk(key, cell, profile)
      chunk.surface.paint(segment)
      chunk.touched = this.clock
      this.dirty.add(key)
    }
  }

  private createChunk(key: string, cell: Vector2, profile: TireTrailProfile): Chunk {
    if (this.chunks.size >= SNOW_TRACK_POOL_LIMIT) {
      let oldest: string | undefined
      let time = Infinity
      for (const [candidate, chunk] of this.chunks) {
        if (chunk.touched < time) { oldest = candidate; time = chunk.touched }
      }
      if (oldest !== undefined) this.release(oldest)
    }
    const origin = { x: cell.x * SIZE, y: cell.y * SIZE }
    const surface = createSnowTrackSurface(this.scene, key, this.pixels, { size: SIZE, origin, night: this.night, profile })
    const depth = profile === this.snowProfile ? SNOW_GROOVE_DEPTH : WORLD_RENDER_DEPTH.road + .45
    const image = this.scene.add.image(origin.x, origin.y, surface.key).setOrigin(0)
      .setDisplaySize(SIZE, SIZE).setDepth(depth).setVisible(false)
    const chunk = { surface, image, profile, ready: false, touched: this.clock, faded: this.clock }
    this.chunks.set(key, chunk)
    return chunk
  }

  private flush(): void {
    // Spread material erasure over the same bounded upload budget.
    let fades = 0
    for (const [key, chunk] of this.chunks) {
      if (this.clock - chunk.touched >= chunk.profile.expiry) { this.release(key); continue }
      if (fades >= 2 || this.clock - chunk.faded < chunk.profile.fadeInterval) continue
      chunk.surface.fade()
      chunk.faded = this.clock
      this.dirty.add(key)
      fades++
    }
    let uploads = 0
    for (const key of this.dirty) {
      const chunk = this.chunks.get(key)
      if (chunk) { chunk.surface.flush(); chunk.ready = true }
      this.dirty.delete(key)
      if (++uploads >= UPLOAD_BUDGET) break
    }
  }

  private release(key: string): void {
    const chunk = this.chunks.get(key)
    if (!chunk) return
    chunk.image.destroy()
    chunk.surface.release()
    this.chunks.delete(key)
    this.dirty.delete(key)
  }

  destroy(): void {
    for (const key of this.chunks.keys()) this.release(key)
    this.sampler.clear()
    this.activeIds.clear()
  }
}
