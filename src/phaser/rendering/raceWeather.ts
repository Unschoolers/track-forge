import type Phaser from 'phaser'
import { weatherDefinition, type WeatherDefinition, type WeatherId } from '@/domain/race/weather'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { lightningIntensity, rainDrop, wetLampPatches, wetRoadPatches } from '@/presentation/raceWeather'
import { groundViewportBounds, type WorldBounds } from '@/presentation/environments/groundTexture'
import { chunkSpatialItems, terrainChunkVisible } from '@/phaser/rendering/raceTerrainChunks'
import { buildLampPosts } from '@/phaser/rendering/lampPostRenderer'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'

export interface RaceWeatherRenderer {
  render(camera: Phaser.Cameras.Scene2D.Camera, elapsed: number, pixelRatio: number): void
  destroy(): void
}

interface WeatherRenderOptions {
  readonly night: boolean
  readonly lowQuality: boolean
  readonly reducedMotion: boolean
}

interface WetBatch {
  readonly graphics: Phaser.GameObjects.Graphics
  readonly bounds: WorldBounds
}

export function createRaceWeather(scene: Phaser.Scene, weather: WeatherId | undefined, geometry: TrackGeometry, options: WeatherRenderOptions): RaceWeatherRenderer | undefined {
  const profile = weatherDefinition(weather)
  if (profile.precipitation === 'none' && !profile.lightning && profile.roadWetness === 0) return undefined
  return new StormWeatherRenderer(scene, profile, geometry, options)
}

class StormWeatherRenderer implements RaceWeatherRenderer {
  private readonly rain: Phaser.GameObjects.Graphics
  private readonly flash: Phaser.GameObjects.Graphics
  private readonly wet: readonly WetBatch[]
  private readonly count: number
  private lastFrame = -1
  private width = 0
  private height = 0

  constructor(scene: Phaser.Scene, private readonly profile: WeatherDefinition, geometry: TrackGeometry, private readonly options: WeatherRenderOptions) {
    this.rain = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.nightLight + 1)
    this.flash = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.nightLight + 2)
    this.count = Math.round((options.lowQuality ? 32 : 84) * profile.precipitationIntensity)
    const patches = [...wetRoadPatches(geometry.ribbon, options.lowQuality ? 256 : 512),
      ...(options.night ? wetLampPatches(geometry.ribbon, buildLampPosts(geometry), options.lowQuality ? 64 : 128) : [])]
    this.wet = chunkSpatialItems(patches, patch => [patch.start, patch.end], 32, 12).map(batch => {
      const graphics = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.road + .3)
      for (const patch of batch.items) {
        const color = patch.tone === 'warm' && options.night ? 0xffb963 : 0xa6cde9
        graphics.lineStyle(patch.width * 1.4, color, .055)
        graphics.lineBetween(patch.start.x, patch.start.y, patch.end.x, patch.end.y)
        graphics.lineStyle(patch.width, color, .18)
        graphics.lineBetween(patch.start.x, patch.start.y, patch.end.x, patch.end.y)
        graphics.lineStyle(Math.max(1, patch.width * .25), color, .26)
        graphics.lineBetween(patch.start.x, patch.start.y, patch.end.x, patch.end.y)
      }
      return { graphics, bounds: batch.bounds }
    })
  }

  render(camera: Phaser.Cameras.Scene2D.Camera, elapsed: number, pixelRatio: number): void {
    const ratio = Math.max(1, pixelRatio)
    const zoom = Math.max(.001, camera.zoom)
    const centerX = camera.scrollX + camera.width / 2
    const centerY = camera.scrollY + camera.height / 2
    const width = camera.width / ratio
    const height = camera.height / ratio
    for (const layer of [this.rain, this.flash]) {
      layer.setPosition(centerX, centerY).setRotation(-camera.rotation).setScale(ratio / zoom)
    }
    const intensity = lightningIntensity(elapsed, this.profile, this.options.reducedMotion)
    const view = groundViewportBounds({ centerX, centerY, width, height, zoom: zoom / ratio, rotation: camera.rotation })
    for (const batch of this.wet) {
      const visible = terrainChunkVisible(batch.bounds, view)
      if (batch.graphics.visible !== visible) batch.graphics.setVisible(visible)
      if (visible) batch.graphics.setAlpha(this.profile.roadWetness * (.7 + .3 * intensity))
    }
    const frame = Math.floor(elapsed * 30)
    const resized = width !== this.width || height !== this.height
    if (resized) {
      this.width = width
      this.height = height
      this.paintFlash()
    }
    if (resized || frame !== this.lastFrame) {
      this.lastFrame = frame
      this.paintRain(this.options.reducedMotion ? 0 : elapsed)
    }
    this.flash.setVisible(intensity > 0).setAlpha(intensity)
  }

  private paintRain(elapsed: number): void {
    const graphics = this.rain
    graphics.clear()
    if (this.profile.precipitation !== 'rain') return
    graphics.lineStyle(1.2, 0xc2ddf5, this.options.night ? .32 : .42)
    for (let index = 0; index < this.count; index++) {
      const drop = rainDrop(index, elapsed)
      const x = (drop.x - .5) * this.width
      const y = (drop.y - .5) * this.height
      const length = 9 + index % 9
      graphics.lineBetween(x, y, x - length * .25, y - length)
    }
  }

  private paintFlash(): void {
    const graphics = this.flash
    graphics.clear()
    if (!this.profile.lightning || this.options.reducedMotion) return
    // Small atmospheric exposure lift; no full-white flash or repeated strobe.
    graphics.fillStyle(0xa6c9ef, .09)
    graphics.fillRect(-this.width / 2, -this.height / 2, this.width, this.height)
    // A distant, branching bolt at the upper edge of the view.
    const x = this.width * .32
    const y = -this.height * .5
    graphics.lineStyle(2, 0xe1edff, .6)
    graphics.beginPath()
    graphics.moveTo(x, y)
    graphics.lineTo(x - 19, y + 28)
    graphics.lineTo(x - 7, y + 40)
    graphics.lineTo(x - 36, y + 77)
    graphics.moveTo(x - 19, y + 28)
    graphics.lineTo(x + 6, y + 45)
    graphics.lineTo(x - 2, y + 59)
    graphics.strokePath()
  }

  destroy(): void {
    this.rain.destroy()
    this.flash.destroy()
    for (const batch of this.wet) batch.graphics.destroy()
  }
}
