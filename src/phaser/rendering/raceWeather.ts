import { SnowGusts } from './snowGusts'
import Phaser from 'phaser'
import type { RaceVehicle } from '@/domain/race/raceState'
import { WheelMaterialSpray } from './puddleSpray'
import { weatherDefinition, type WeatherDefinition, type WeatherId } from '@/domain/race/weather'
import type { ZoneItem } from '@/presentation/environments/zoneItem'
import type { ReflectionTrack } from './puddleReflectionTexture'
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
  readonly zoneItems?: readonly ZoneItem[] | undefined
  readonly track?: ReflectionTrack | undefined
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

function allowsContactEffects(scene: Phaser.Scene, options: WeatherRenderOptions): options is WeatherRenderOptions & { quality: 'medium' | 'high' } {
  return options.quality !== 'low' && !options.reducedMotion && scene.game.renderer.type === Phaser.WEBGL
}

const NIGHT_SKY = {
  grass: { rain: 0x022639, snow: 0x113968, bounce: 0x06526a },
  desert: { rain: 0x191334, snow: 0x32245b, bounce: 0xba673e },
  cityscape: { rain: 0x001336, snow: 0x0b285a, bounce: 0x276dd5 },
  'kids-room': { rain: 0x180941, snow: 0x301765, bounce: 0xd03aa2 },
} as const
// Leave enough of the baked terrain contrast for nearby lamp pools to read
// through the haze. The gradient stays on the existing weather quad.
const NIGHT_EXPOSURE = { leading: .37, side: .12, trailing: .08, ambient: .13 }

// Use the existing single exposure quad. The colder leading edge frames the
// track while the trailing edge picks up light from the local material.
const STORM_SKY = {
  grass: { rain: 0x092136, bounce: 0x264749, snow: 0x588fb3 },
  desert: { rain: 0x242139, bounce: 0x68483e, snow: 0x997e85 },
  cityscape: { rain: 0x091632, bounce: 0x224260, snow: 0x466d9b },
  'kids-room': { rain: 0x161849, bounce: 0x4e3774, snow: 0x8573c9 },
} satisfies Record<TrackEnvironmentId, { rain: number; bounce: number; snow: number }>
const RAIN_EXPOSURE = { leading: .72, side: .46, trailing: .23, ambient: .38 }
const SNOW_EXPOSURE = { leading: .43, side: .17, trailing: .035, ambient: .14 }

class StormWeatherRenderer implements RaceWeatherRenderer {
  private readonly precipitation: FallingPrecipitation | undefined
  private readonly snow: SnowRoadMaterial | undefined
  private readonly gusts: SnowGusts | undefined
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
    this.snow = profile.surfaceWeathering === 'snow' ? new SnowRoadMaterial(scene, geometry, options.quality, { night: options.night, environment: options.environment, captureCoverage: profile.vehicleBehavior.wheelContact === 'snow' }) : undefined
    this.snowTracks = new SnowTrackRenderer(scene, geometry, options.quality, { night: options.night, roadCoverage: this.snow?.coverage, environment: options.environment, wet: profile.roadWetness > 0 })
    if (allowsContactEffects(scene, options)) {
      if (this.snow) this.gusts = new SnowGusts(scene)
      if (profile.vehicleBehavior.wheelContact === 'snow' && this.snow) this.spray = new WheelMaterialSpray(scene, geometry, options.quality, options.night, { kind: 'snow', coverage: this.snow.coverage })
      else if (profile.vehicleBehavior.wheelContact === 'water') this.spray = new WheelMaterialSpray(scene, geometry, options.quality, options.night, { kind: 'water' })
    }
    this.flash = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.nightLight + 2)
    this.atmosphere = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.nightLight + .5)
    this.wet = profile.roadWetness > 0 ? new WetRoadMaterial(scene, geometry, options.environment, {
      quality: options.quality, night: options.night, wetness: profile.roadWetness, track: options.track, zoneItems: options.zoneItems,
    }) : undefined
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
    this.gusts?.render(camera, rotation, this.clock)
    this.spray?.render(running ? vehicles : [], deltaSeconds)
    this.snowTracks.render(running ? vehicles : [], deltaSeconds, rotation)
    const intensity = lightningIntensity(elapsed, this.profile, this.options.reducedMotion)
    this.wet?.render(rotation, { elapsed: this.clock, flash: intensity, vehicles: lights })
    const resized = width !== this.width || height !== this.height
    if (resized) {
      this.width = width
      this.height = height
      this.paintFlash()
      this.paintSky()
    }
    this.flash.setVisible(intensity > 0).setAlpha(intensity)
  }

  private paintSky(): void {
    const { night, environment } = this.options
    const sky = (night ? NIGHT_SKY : STORM_SKY)[environment]
    const snow = this.profile.surfaceWeathering === 'snow'
    const exposure = night ? NIGHT_EXPOSURE : snow ? SNOW_EXPOSURE : RAIN_EXPOSURE
    const upper = snow ? sky.snow : sky.rain
    const lower = snow && !night ? 0xf9fcff : sky.bounce
    const layer = this.atmosphere.clear()
    if (layer.scene.game.renderer.type === Phaser.WEBGL) {
      layer.fillGradientStyle(upper, upper, lower, lower, exposure.leading, exposure.side, exposure.side, exposure.trailing)
    } else layer.fillStyle(upper, exposure.ambient)
    layer.fillRect(-this.width / 2, -this.height / 2, this.width, this.height)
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
    this.gusts?.destroy()
    this.snowTracks.destroy()
    this.snow?.destroy()
    this.spray?.destroy()
    this.flash.destroy()
    this.atmosphere.destroy()
    this.wet?.destroy()
  }
}
