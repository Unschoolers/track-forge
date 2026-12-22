import Phaser from 'phaser'
import type { RaceVehicle } from '@/domain/race/raceState'
import { WheelMaterialSpray } from './puddleSpray'
import { weatherDefinition, type WeatherDefinition, type WeatherId } from '@/domain/race/weather'
import type { Track } from '@/domain/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { lightningIntensity } from '@/presentation/raceWeather'
import { WetRoadMaterial } from './wetRoadMaterial'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { VehicleLightTransform } from './vehicleRenderer'
import { FallingPrecipitation } from '@/phaser/rendering/fallingRain'
import { SnowRoadMaterial } from './snowRoadMaterial'
import { SnowTrackRenderer } from './snowTrackRenderer'
import type { GraphicsQuality } from '@/application/ports/storage'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'

export interface RaceWeatherRenderer {
  render(camera: Phaser.Cameras.Scene2D.Camera, elapsed: number, pixelRatio: number, options: {
    rotation: number
    deltaSeconds: number
    lights: readonly VehicleLightTransform[]
    vehicles: readonly RaceVehicle[]
    running: boolean
  }): void
  destroy(): void
}

interface WeatherRenderOptions {
  readonly night: boolean
  readonly quality: GraphicsQuality
  readonly environment: TrackEnvironmentId
  readonly reducedMotion: boolean
  readonly track?: Pick<Track, 'trees' | 'scenery'> | undefined
}

export function createRaceWeather(scene: Phaser.Scene, weather: WeatherId | undefined, geometry: TrackGeometry, options: WeatherRenderOptions): RaceWeatherRenderer | undefined {
  const profile = weatherDefinition(weather)
  if (profile.precipitation === 'none' && !profile.lightning && profile.surfaceWeathering === 'none') {
    const trails = new SnowTrackRenderer(scene, geometry, options.quality, { night: options.night, roadCoverage: undefined, environment: options.environment })
    return {
      render: (_camera, _elapsed, _ratio, { deltaSeconds: dt, vehicles, running, rotation }) => trails.render(running ? vehicles : [], dt, rotation),
      destroy: () => trails.destroy(),
    }
  }
  return new StormWeatherRenderer(scene, profile, geometry, options)
}

class StormWeatherRenderer implements RaceWeatherRenderer {
  private readonly precipitation: FallingPrecipitation | undefined
  private readonly snow: SnowRoadMaterial | undefined
  private readonly snowTracks: SnowTrackRenderer
  private readonly spray: WheelMaterialSpray | undefined
  private readonly flash: Phaser.GameObjects.Graphics
  private readonly wet: WetRoadMaterial | undefined
  private readonly atmosphere: Phaser.GameObjects.Graphics
  private clock = 0
  private width = 0
  private height = 0

  constructor(scene: Phaser.Scene, private readonly profile: WeatherDefinition, geometry: TrackGeometry, private readonly options: WeatherRenderOptions) {
    this.precipitation = profile.precipitation !== 'none' && !options.reducedMotion
      ? new FallingPrecipitation(scene, profile.precipitationIntensity, options.quality, options.night, profile.precipitation) : undefined
    const contactEffects = options.quality !== 'low' && !options.reducedMotion && scene.game.renderer.type === Phaser.WEBGL
    this.snow = profile.surfaceWeathering === 'snow' ? new SnowRoadMaterial(scene, geometry, options.quality, options.night, profile.vehicleBehavior.wheelContact === 'snow') : undefined
    this.snowTracks = new SnowTrackRenderer(scene, geometry, options.quality, { night: options.night, roadCoverage: this.snow?.coverage, environment: options.environment, wet: profile.roadWetness > 0 })
    if (contactEffects) {
      if (profile.vehicleBehavior.wheelContact === 'snow' && this.snow) this.spray = new WheelMaterialSpray(scene, geometry, options.quality, options.night, { kind: 'snow', coverage: this.snow.coverage })
      else if (profile.vehicleBehavior.wheelContact === 'water') this.spray = new WheelMaterialSpray(scene, geometry, options.quality, options.night, { kind: 'water' })
    }
    this.flash = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.nightLight + 2)
    this.atmosphere = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.nightLight + .5)
    this.wet = profile.roadWetness > 0 ? new WetRoadMaterial(scene, geometry, options.environment, { quality: options.quality, night: options.night, wetness: profile.roadWetness, track: options.track }) : undefined
  }

  render(camera: Phaser.Cameras.Scene2D.Camera, elapsed: number, pixelRatio: number, { rotation, deltaSeconds, lights, vehicles, running }: {
    rotation: number
    deltaSeconds: number
    lights: readonly VehicleLightTransform[]
    vehicles: readonly RaceVehicle[]
    running: boolean
  }): void {
    const ratio = Math.max(1, pixelRatio)
    const zoom = Math.max(.001, camera.zoom)
    const centerX = camera.scrollX + camera.width / 2
    const centerY = camera.scrollY + camera.height / 2
    const width = camera.width / ratio
    const height = camera.height / ratio
    this.flash.setPosition(centerX, centerY).setRotation(-rotation).setScale(ratio / zoom)
    this.atmosphere.setPosition(centerX, centerY).setRotation(-rotation).setScale(ratio / zoom)
    if (!this.options.reducedMotion) this.clock += Math.max(0, Math.min(.1, deltaSeconds))
    this.precipitation?.render(camera, ratio, rotation, deltaSeconds)
    this.spray?.render(running ? vehicles : [], deltaSeconds)
    this.snowTracks.render(running ? vehicles : [], deltaSeconds, rotation)
    const intensity = lightningIntensity(elapsed, this.profile, this.options.reducedMotion)
    this.wet?.render(centerX, centerY, rotation, { elapsed: this.clock, flash: intensity, vehicles: lights })
    const resized = width !== this.width || height !== this.height
    if (resized) {
      this.width = width
      this.height = height
      this.paintFlash()
      const snow = this.profile.surfaceWeathering === 'snow'
      this.atmosphere.clear().fillStyle(snow ? 0xc2d8e8 : 0x152638, snow ? (this.options.night ? .035 : .055) : (this.options.night ? .05 : .17))
        .fillRect(-width / 2, -height / 2, width, height)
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
    this.precipitation?.destroy()
    this.snowTracks.destroy()
    this.snow?.destroy()
    this.spray?.destroy()
    this.flash.destroy()
    this.atmosphere.destroy()
    this.wet?.destroy()
  }
}
