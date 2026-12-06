import type Phaser from 'phaser'
import type { GraphicsQuality } from '@/application/ports/storage'
import type { RaceVehicle } from '@/domain/race/raceState'
import type { Vector2 } from '@/domain/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { SNOW_TRACK_CHUNK_SIZE as SIZE, SnowTrailSampler, snowTrailChunks, type SnowTrailSegment, type TrackVehicle } from '@/presentation/snowTrails'
import { WORLD_RENDER_DEPTH } from './renderLayers'

const CHUNK_LIMIT = 48
const UPLOAD_INTERVAL = 1 / 15
const UPLOAD_BUDGET = 4
const FADE_INTERVAL = 4
const EXPIRE_SECONDS = 48
let nextRenderer = 0

interface Chunk {
  readonly texture: Phaser.Textures.CanvasTexture
  readonly image: Phaser.GameObjects.Image
  readonly origin: Vector2
  touched: number
  faded: number
}

/** Bounded, world-space persistent tire marks. One image per occupied chunk,
 * never a sprite per stroke. Only dirty canvases are uploaded, at most 60/s. */
export class SnowTrackRenderer {
  private readonly prefix = 'snow-tracks-' + ++nextRenderer
  private readonly sampler = new SnowTrailSampler()
  private readonly chunks = new Map<string, Chunk>()
  private readonly dirty = new Set<string>()
  private readonly activeIds = new Set<string>()
  private readonly pixels: number
  private clock = 0
  private uploadCarry = 0

  constructor(private readonly scene: Phaser.Scene, private readonly geometry: TrackGeometry, quality: GraphicsQuality, private readonly night: boolean, private readonly roadCoverage: (point: Vector2) => number) {
    this.pixels = quality === 'high' ? SIZE : SIZE / 2
  }

  render(vehicles: readonly RaceVehicle[], deltaSeconds: number): void {
    const dt = Math.max(0, Math.min(.1, deltaSeconds))
    if (dt === 0) return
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

  private readonly accepts = (point: Vector2, vehicle: TrackVehicle): boolean =>
    this.geometry.path.terrainSurface.materialAt(point) !== 'water' &&
    (vehicle.currentSurface === 'grass' || this.roadCoverage(point) > .18)

  private paint(segment: SnowTrailSegment): void {
    for (const cell of snowTrailChunks(segment)) {
      const key = this.prefix + ':' + cell.x + ':' + cell.y
      const chunk = this.chunks.get(key) ?? this.createChunk(key, cell)
      const { context } = chunk.texture
      const scale = this.pixels / SIZE
      context.save()
      context.setTransform(scale, 0, 0, scale, -chunk.origin.x * scale, -chunk.origin.y * scale)
      context.lineCap = 'round'
      context.lineJoin = 'round'
      const stroke = (width: number, color: string): void => {
        context.lineWidth = width
        context.strokeStyle = color
        context.beginPath()
        context.moveTo(segment.from.x, segment.from.y)
        context.lineTo(segment.to.x, segment.to.y)
        context.stroke()
      }
      // Soft displaced powder edges, then a blue-gray compressed center.
      stroke(segment.width + 2, this.night ? 'rgba(175,197,219,.13)' : 'rgba(250,253,255,.28)')
      stroke(segment.width, 'rgba(87,119,151,' + segment.strength * (this.night ? .7 : 1) + ')')
      context.restore()
      chunk.touched = this.clock
      this.dirty.add(key)
    }
  }

  private createChunk(key: string, cell: Vector2): Chunk {
    if (this.chunks.size >= CHUNK_LIMIT) {
      let oldest: string | undefined
      let time = Infinity
      for (const [candidate, chunk] of this.chunks) {
        if (chunk.touched < time) { oldest = candidate; time = chunk.touched }
      }
      if (oldest !== undefined) this.release(oldest)
    }
    const texture = this.scene.textures.createCanvas(key, this.pixels, this.pixels)
    if (!texture) throw new Error('Could not create snow tire track chunk')
    const origin = { x: cell.x * SIZE, y: cell.y * SIZE }
    const image = this.scene.add.image(origin.x, origin.y, key).setOrigin(0)
      .setDisplaySize(SIZE, SIZE).setDepth(WORLD_RENDER_DEPTH.road + .45)
    const chunk = { texture, image, origin, touched: this.clock, faded: this.clock }
    this.chunks.set(key, chunk)
    return chunk
  }

  private flush(): void {
    // Spread snowfall erasure over the same bounded upload budget.
    let fades = 0
    for (const [key, chunk] of this.chunks) {
      if (this.clock - chunk.touched >= EXPIRE_SECONDS) { this.release(key); continue }
      if (fades >= 2 || this.clock - chunk.faded < FADE_INTERVAL) continue
      const context = chunk.texture.context
      context.save()
      context.globalCompositeOperation = 'destination-out'
      context.fillStyle = 'rgba(0,0,0,.20)'
      context.fillRect(0, 0, this.pixels, this.pixels)
      context.restore()
      chunk.faded = this.clock
      this.dirty.add(key)
      fades++
    }
    let uploads = 0
    for (const key of this.dirty) {
      this.chunks.get(key)?.texture.refresh()
      this.dirty.delete(key)
      if (++uploads >= UPLOAD_BUDGET) break
    }
  }

  private release(key: string): void {
    const chunk = this.chunks.get(key)
    if (!chunk) return
    chunk.image.destroy()
    this.scene.textures.remove(key)
    this.chunks.delete(key)
    this.dirty.delete(key)
  }

  destroy(): void {
    for (const key of this.chunks.keys()) this.release(key)
    this.sampler.clear()
    this.activeIds.clear()
  }
}
