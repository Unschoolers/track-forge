import type Phaser from 'phaser'
import { weatherDefinition, type WeatherDefinition, type WeatherId } from '@/domain/race/weather'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { lightningIntensity, wetLampPatches, wetRoadPatches } from '@/presentation/raceWeather'
import { groundViewportBounds, type WorldBounds } from '@/presentation/environments/groundTexture'
import { chunkSpatialItems, terrainChunkVisible } from '@/phaser/rendering/raceTerrainChunks'
import { buildLampPosts } from '@/phaser/rendering/lampPostRenderer'
import { FallingRain } from '@/phaser/rendering/fallingRain'
import type { GraphicsQuality } from '@/application/ports/storage'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'

export interface RaceWeatherRenderer {
  render(camera: Phaser.Cameras.Scene2D.Camera, elapsed: number, pixelRatio: number, rotation: number, deltaSeconds: number): void
  destroy(): void
}

interface WeatherRenderOptions {
  readonly night: boolean
  readonly quality: GraphicsQuality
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
  private readonly rain: FallingRain | undefined
  private readonly flash: Phaser.GameObjects.Graphics
  private readonly wet: readonly WetBatch[]
  private width = 0
  private height = 0

  constructor(scene: Phaser.Scene, private readonly profile: WeatherDefinition, geometry: TrackGeometry, private readonly options: WeatherRenderOptions) {
    this.rain = profile.precipitation === 'rain' && !options.reducedMotion
      ? new FallingRain(scene, profile.precipitationIntensity, options.quality, options.night) : undefined
    this.flash = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.nightLight + 2)
    const patches = [...wetRoadPatches(geometry.ribbon, options.quality === 'low' ? 256 : 512),
      ...(options.night ? wetLampPatches(geometry.ribbon, buildLampPosts(geometry), options.quality === 'low' ? 64 : 128) : [])]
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

  render(camera: Phaser.Cameras.Scene2D.Camera, elapsed: number, pixelRatio: number, rotation: number, deltaSeconds: number): void {
    const ratio = Math.max(1, pixelRatio)
    const zoom = Math.max(.001, camera.zoom)
    const centerX = camera.scrollX + camera.width / 2
    const centerY = camera.scrollY + camera.height / 2
    const width = camera.width / ratio
    const height = camera.height / ratio
    this.flash.setPosition(centerX, centerY).setRotation(-rotation).setScale(ratio / zoom)
    this.rain?.render(camera, ratio, rotation, deltaSeconds)
    const intensity = lightningIntensity(elapsed, this.profile, this.options.reducedMotion)
    const view = groundViewportBounds({ centerX, centerY, width, height, zoom: zoom / ratio, rotation })
    for (const batch of this.wet) {
      const visible = terrainChunkVisible(batch.bounds, view)
      if (batch.graphics.visible !== visible) batch.graphics.setVisible(visible)
      if (visible) batch.graphics.setAlpha(this.profile.roadWetness * (.7 + .3 * intensity))
    }
    const resized = width !== this.width || height !== this.height
    if (resized) {
      this.width = width
      this.height = height
      this.paintFlash()
    }
    this.flash.setVisible(intensity > 0).setAlpha(intensity)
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
    this.rain?.destroy()
    this.flash.destroy()
    for (const batch of this.wet) batch.graphics.destroy()
  }
}
