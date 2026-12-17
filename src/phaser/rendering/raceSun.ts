import type Phaser from 'phaser'
import type { Vector2 } from '@/domain/model'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import grass from '@/assets/normal-maps/environments/meadow/ground.png?url&no-inline'
import desert from '@/assets/normal-maps/environments/desert/ground.png?url&no-inline'
import cityscape from '@/assets/normal-maps/environments/cityscape/ground.png?url&no-inline'
import kidsRoom from '@/assets/normal-maps/environments/kids-room/ground.png?url&no-inline'
import blue from '@/assets/normal-maps/vehicles/blue.png?url&no-inline'
import red from '@/assets/normal-maps/vehicles/red.png?url&no-inline'
import green from '@/assets/normal-maps/vehicles/green.png?url&no-inline'
import yellow from '@/assets/normal-maps/vehicles/yellow.png?url&no-inline'
import vintage from '@/assets/normal-maps/vehicles/yellow-vintage.png?url&no-inline'
import monsterTruck from '@/assets/normal-maps/vehicles/green-monster-truck.png?url&no-inline'
import { MONSTER_TRUCK_SKIN_ID } from '@/domain/progression/vehicleSkins'
import { WORLD_LIGHTING } from './lighting'
import { bakeGroundSun } from './groundSunBake'

const groundMaps = { grass, desert, cityscape, 'kids-room': kidsRoom } satisfies Record<TrackEnvironmentId, string>
const carMaps = { blue, red, green, yellow, vintage, [MONSTER_TRUCK_SKIN_ID]: monsterTruck }
type VehicleNormalKey = keyof typeof carMaps
export const RACE_SUN_DEFAULTS = { intensity: 1.3, ambient: .50, color: 0xffffff } as const
const mapKey = (name: string): string => `race-sun-normal-${name}`

export interface RaceSunConfig {
  readonly angle: number
  readonly intensity: number
  readonly ambient: number
  readonly selfShadow: boolean
}

function bounded(value: string | null, fallback: number, min: number, max: number): number {
  if (value === null || value.trim() === '') return fallback
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback
}

/** Daytime race lighting follows graphics quality; overrides are for QA only. */
export function raceSunConfig(search: string, night: boolean, lowQuality: boolean): RaceSunConfig | undefined {
  if (night || lowQuality) return undefined
  const params = new URLSearchParams(search)
  const query = params.has('qa') ? params : new URLSearchParams()
  if (query.get('raceSun') === '0') return undefined
  const direction = WORLD_LIGHTING.sunShadowDirection
  const defaultAngle = Math.atan2(-direction.y, -direction.x) * 180 / Math.PI
  return {
    angle: bounded(query.get('sunAngle'), defaultAngle, -360, 360) * Math.PI / 180,
    intensity: bounded(query.get('sunIntensity'), RACE_SUN_DEFAULTS.intensity, 0, 4),
    ambient: bounded(query.get('sunAmbient'), RACE_SUN_DEFAULTS.ambient, .1, 1),
    selfShadow: query.get('sunSelfShadow') === '1',
  }
}

/** Distant native point light approximates a fixed world-space sun.
 * Distance scales with track extent so the direction varies little across it. */
export function raceSunPlacement(points: readonly Vector2[], angle: number) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const point of points) {
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }
  if (!points.length) minX = minY = maxX = maxY = 0
  const distance = Math.max(2048, Math.hypot(maxX - minX, maxY - minY) * 4)
  return {
    x: (minX + maxX) / 2 + Math.cos(angle) * distance,
    y: (minY + maxY) / 2 + Math.sin(angle) * distance,
    z: distance / 1.55,
    radius: distance * 3,
  }
}

/** Race-only ownership. Existing unlit textures and cached world atlases stay intact. */
export class RaceSun {
  private readonly loadedKeys = new Set<string>()
  private readonly litKeys = new Set<string>()

  constructor(private readonly scene: Phaser.Scene, private readonly environment: TrackEnvironmentId,
    private readonly config: RaceSunConfig) {}

  get reflectionLight(): { readonly angle: number; readonly strength: number } {
    return { angle: this.config.angle, strength: Math.min(1, .15 + this.config.intensity * .65) }
  }

  preload(): void {
    this.queue('ground', groundMaps[this.environment])
    for (const [car, url] of Object.entries(carMaps)) this.queue(car, url)
  }

  private queue(name: string, url: string): void {
    const key = mapKey(name)
    if (!this.scene.textures.exists(key)) this.scene.load.image(key, url)
    this.loadedKeys.add(key)
  }

  start(points: readonly Vector2[]): void {
    for (const key of this.loadedKeys) {
      if (!this.scene.textures.exists(key)) throw new Error(`Missing race sun normal map: ${key}`)
    }
    const sun = raceSunPlacement(points, this.config.angle)
    const channel = Math.round(this.config.ambient * 255)
    this.scene.lights.enable().setAmbientColor(channel * 0x010101)
    const light = this.scene.lights.addLight(sun.x, sun.y, sun.radius, RACE_SUN_DEFAULTS.color, this.config.intensity)
    light.z = sun.z
  }

  apply(image: Phaser.GameObjects.Image): void {
    image.setLighting(true)
    image.setSelfShadow(this.config.selfShadow)
  }

  texture(base: string, normal: 'ground' | VehicleNormalKey): string {
    const key = `race-sun-lit-${base}`
    if (this.litKeys.has(key)) return key
    const source = this.scene.textures.get(base).getSourceImage()
    const normalImage = this.scene.textures.get(mapKey(normal)).getSourceImage()
    if (!(normalImage instanceof HTMLImageElement)) throw new Error(`Expected normal-map image: ${normal}`)
    if (!(source instanceof HTMLImageElement || source instanceof HTMLCanvasElement)) {
      throw new Error(`Unsupported race sun diffuse texture: ${base}`)
    }
    if (normal === 'ground') {
      const canvas = bakeGroundSun(source, normalImage, this.config)
      if (!this.scene.textures.addCanvas(key, canvas)) throw new Error(`Could not register sunlit ground: ${key}`)
      this.litKeys.add(key)
      return key
    }
    const texture = source instanceof HTMLImageElement
      ? this.scene.textures.addImage(key, source)
      : this.scene.textures.addCanvas(key, source)
    if (!texture) throw new Error(`Could not register lit texture: ${key}`)
    this.litKeys.add(key)
    texture.setDataSource(normalImage)
    return key
  }

  destroy(): void {
    this.scene.lights.disable()
    for (const key of this.litKeys) this.scene.textures.remove(key)
    for (const key of this.loadedKeys) this.scene.textures.remove(key)
    this.litKeys.clear()
    this.loadedKeys.clear()
  }
}
