import Phaser from 'phaser'
import type { GraphicsQuality } from '@/application/ports/storage'
import { weatherDefinition, type WeatherId } from '@/domain/race/weather'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { Track, Vector2 } from '@/domain/model'
import type { RoadRibbonQuad } from '@/presentation/environments/roadRibbonQuads'
import { groundedRoadQuads, planWetRoadMask, wetRoadQuads, type MaskPlan } from '@/presentation/wetRoadMask'
import { fillRoadPolygon, shoulderLandClip } from '@/presentation/environments/roadShoulder'
import { buildLampLights, buildLampPosts, type LampLight } from './lampPostRenderer'
import type { VehicleLightTransform } from './vehicleRenderer'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import { WET_SURFACE, wetRoadFragment } from './wetRoadShader'
import { createPuddleReflectionTexture } from './puddleReflectionTexture'
import meadow from '@/assets/normal-maps/environments/meadow/roads.png?url&no-inline'
import desert from '@/assets/normal-maps/environments/desert/roads.png?url&no-inline'
import cityscape from '@/assets/normal-maps/environments/cityscape/roads.png?url&no-inline'
import kidsRoom from '@/assets/normal-maps/environments/kids-room/roads.png?url&no-inline'

const NORMALS = { grass: meadow, desert, cityscape, 'kids-room': kidsRoom } satisfies Record<TrackEnvironmentId, string>
const normalKey = (environment: TrackEnvironmentId) => `weather-road-normal-${environment}`
const QUALITY = {
  high: { maskSize: 2048, reflectionSize: 1024, lamps: 8, vehicles: 8 },
  medium: { maskSize: 1024, reflectionSize: 512, lamps: 2, vehicles: 4 },
  low: { maskSize: 512, reflectionSize: 0, lamps: 0, vehicles: 0 },
} as const

type Light = [number, number, number, number]
const noLight = (): Light => [0, 0, 0, 0]
const LAMP_REFLECTION = { roadFraction: .62, radius: 92, strength: .88 } as const
const NIGHT_VEHICLE_REFLECTION = {
  head: { offset: 29, radius: 48, strength: .92 },
  tail: { offset: -24, radius: 45, strength: -.77, braking: -.98 },
} as const
const DAMP_FALLBACK = { street: '#293f50', dirt: '#493525', ice: '#7290a1' } as const
const VERGE_FALLBACK = { grass: '#202417', desert: '#493525', cityscape: '#101a23', 'kids-room': '#302035' } as const
let maskId = 0

export function preloadWetRoadNormal(scene: Phaser.Scene, environment: TrackEnvironmentId, weather: WeatherId | undefined, quality: GraphicsQuality): void {
  if (weatherDefinition(weather).roadWetness <= 0 || quality === 'low' || scene.game.renderer.type !== Phaser.WEBGL) return
  const key = normalKey(environment)
  if (!scene.textures.exists(key)) scene.load.image(key, NORMALS[environment])
}

function paintWetVerges(context: CanvasRenderingContext2D, quads: readonly RoadRibbonQuad[], land: Path2D | undefined, color: string): void {
  context.save()
  if (land) context.clip(land, 'evenodd')
  context.fillStyle = color
  for (const quad of quads) fillRoadPolygon(context, quad.edge)
  context.restore()
}

function paintMask(context: CanvasRenderingContext2D, quads: readonly RoadRibbonQuad[], plan: MaskPlan,
  { daylight, fallback }: { daylight: { land: Path2D | undefined } | undefined; fallback: TrackEnvironmentId | undefined }): void {
  const sx = plan.width / plan.extent.x, sy = plan.height / plan.extent.y
  context.setTransform(sx, 0, 0, sy, -plan.origin.x * sx, -plan.origin.y * sy)
  if (daylight) paintWetVerges(context, quads, daylight.land, fallback ? VERGE_FALLBACK[fallback] : `rgb(0,0,${WET_SURFACE.verge})`)
  for (const quad of quads) {
    const dx = quad.to.x - quad.from.x, dy = quad.to.y - quad.from.y
    const length = Math.hypot(dx, dy)
    if (length <= .001) continue
    const r = Math.round((dx / length * .5 + .5) * 255)
    const g = Math.round((dy / length * .5 + .5) * 255)
    context.fillStyle = fallback ? DAMP_FALLBACK[quad.surface] : `rgb(${r},${g},${WET_SURFACE[quad.surface]})`
    fillRoadPolygon(context, quad.road)
  }
}

function createWetMask(scene: Phaser.Scene, geometry: TrackGeometry,
  { size, night, fallback }: { size: number; night: boolean; fallback: TrackEnvironmentId | undefined }) {
  const quads = night ? wetRoadQuads(geometry) : groundedRoadQuads(geometry)
  const plan = planWetRoadMask(quads, size, night ? 'road' : 'edge')
  if (!plan) return undefined
  const key = `weather-road-mask-${++maskId}`
  const mask = scene.textures.createCanvas(key, plan.width, plan.height)
  if (!mask) throw new Error('Could not create wet road mask')
  paintMask(mask.context, quads, plan, { daylight: night ? undefined : { land: shoulderLandClip(geometry) }, fallback })
  mask.refresh()
  return { key, plan }
}

function midpoint(points: readonly [Vector2, Vector2]): Vector2 {
  return { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 }
}

function nightVehicleLights(vehicle: VehicleLightTransform, head: Vector2, tail: Vector2): [Light, Light] {
  const x = Math.cos(vehicle.angle), y = Math.sin(vehicle.angle)
  const { head: front, tail: rear } = NIGHT_VEHICLE_REFLECTION
  return [
    [head.x + x * front.offset, head.y + y * front.offset, front.radius, front.strength],
    [tail.x + x * rear.offset, tail.y + y * rear.offset, rear.radius, vehicle.braking ? rear.braking : rear.strength],
  ]
}

export function wetVehicleLights(vehicles: readonly VehicleLightTransform[], limit: number, night = false): Light[] {
  const result: Light[] = []
  for (const vehicle of vehicles) {
    const head = midpoint(vehicle.headlights), tail = midpoint(vehicle.taillights)
    if (night) result.push(...nightVehicleLights(vehicle, head, tail))
    else result.push([head.x, head.y, 52, .92], [tail.x, tail.y, 39, vehicle.braking ? -.95 : -.38])
  }
  return result.slice(0, limit)
}

function nearbyLamps(lamps: readonly LampLight[], x: number, y: number, limit: number): Light[] {
  if (limit === 0) return []
  const nearest: { lamp: LampLight; distance: number }[] = []
  for (const lamp of lamps) {
    const distance = (lamp.center.x - x) ** 2 + (lamp.center.y - y) ** 2
    const before = nearest.findIndex(entry => distance < entry.distance)
    if (before >= 0) nearest.splice(before, 0, { lamp, distance })
    else if (nearest.length < limit) nearest.push({ lamp, distance })
    if (nearest.length > limit) nearest.pop()
  }
  return nearest.map(({ lamp: { fixture, center } }) => [
    fixture.x + (center.x - fixture.x) * LAMP_REFLECTION.roadFraction,
    fixture.y + (center.y - fixture.y) * LAMP_REFLECTION.roadFraction,
    LAMP_REFLECTION.radius, LAMP_REFLECTION.strength,
  ])
}

/** One native shader over a bounded world-space mask, not one shader per
 * tile. Existing road atlases, material caches and gameplay stay untouched. */
export class WetRoadMaterial {
  private readonly maskKey: string | undefined
  private readonly reflectionKey: string | undefined
  private readonly shader: Phaser.GameObjects.Shader | undefined
  private readonly fallback: Phaser.GameObjects.Image | undefined
  private readonly lamps: readonly LampLight[]
  private readonly config: typeof QUALITY[GraphicsQuality]
  private readonly lights: Light[]
  private lampCell = ''
  private readonly viewAxis: [number, number] = [0, 1]
  private elapsed = 0
  private flash = 0

  private readonly night: boolean
  private readonly wetness: number

  constructor(private readonly scene: Phaser.Scene, geometry: TrackGeometry, environment: TrackEnvironmentId,
    { quality, night, wetness, track }: { quality: GraphicsQuality; night: boolean; wetness: number; track?: (Pick<Track, 'trees' | 'scenery'>) | undefined }) {
    this.night = night
    this.wetness = wetness
    const useShader = quality !== 'low' && scene.game.renderer.type === Phaser.WEBGL
    this.config = QUALITY[useShader ? quality : 'low']
    this.lights = Array.from({ length: this.config.lamps + this.config.vehicles }, noLight)
    this.lamps = useShader && night ? buildLampLights(buildLampPosts(geometry)).filter(lamp => !lamp.bridge) : []
    const mask = createWetMask(scene, geometry, { size: this.config.maskSize, night, fallback: useShader ? undefined : environment })
    if (!mask) return
    const { key, plan } = mask
    this.maskKey = key
    const x = plan.origin.x + plan.extent.x / 2, y = plan.origin.y + plan.extent.y / 2
    const depth = WORLD_RENDER_DEPTH.road + .3
    if (!useShader) {
      this.fallback = scene.add.image(x, y, key).setDisplaySize(plan.extent.x, plan.extent.y)
        .setDepth(depth).setAlpha(.30 * wetness)
      return
    }
    const normal = normalKey(environment)
    if (!scene.textures.exists(normal)) throw new Error(`Missing bundled wet road normal map: ${environment}`)
    this.reflectionKey = track ? createPuddleReflectionTexture(scene, `${key}-reflection`, plan, { geometry, track, environment, night, maxSize: this.config.reflectionSize }) : undefined
    const textures = this.reflectionKey ? [key, normal, this.reflectionKey] : [key, normal]
    const size = [plan.extent.x, plan.extent.y]
    const origin = [plan.origin.x, plan.origin.y]
    this.shader = scene.add.shader({
      name: `trackforge-wet-road-${quality}-${environment}-${night ? 'night' : 'day'}`,
      fragmentSource: wetRoadFragment(quality === 'high', this.lights.length, !!this.reflectionKey, environment, night),
      setupUniforms: (setUniform: (name: string, value: number | number[]) => void) => {
        setUniform('roadMask', 0); setUniform('roadNormals', 1)
        if (this.reflectionKey) setUniform('sceneryReflection', 2)
        setUniform('worldOrigin', origin); setUniform('worldExtent', size)
        setUniform('viewAxis', this.viewAxis); setUniform('time', this.elapsed)
        setUniform('wetness', this.wetness)
        setUniform('flash', this.flash)
        for (const [i, light] of this.lights.entries()) setUniform(`light${i}`, light)
      },
    }, x, y, plan.extent.x, plan.extent.y, textures).setDepth(depth)
  }

  render(x: number, y: number, rotation: number, { elapsed, flash, vehicles }: { elapsed: number; flash: number; vehicles: readonly VehicleLightTransform[] }): void {
    if (!this.shader) return
    this.elapsed = elapsed
    this.flash = flash
    this.viewAxis[0] = Math.sin(rotation); this.viewAxis[1] = Math.cos(rotation)
    const cell = `${Math.floor(x / 128)}:${Math.floor(y / 128)}`
    if (cell !== this.lampCell) {
      this.lampCell = cell
      const lamps = nearbyLamps(this.lamps, x, y, this.config.lamps)
      for (let i = 0; i < this.config.lamps; i++) this.lights[i] = lamps[i] ?? noLight()
    }
    const dynamic = wetVehicleLights(vehicles, this.config.vehicles, this.night)
    for (let i = 0; i < this.config.vehicles; i++) this.lights[this.config.lamps + i] = dynamic[i] ?? noLight()
  }

  destroy(): void {
    this.shader?.destroy()
    this.fallback?.destroy()
    if (this.maskKey) this.scene.textures.remove(this.maskKey)
    if (this.reflectionKey) this.scene.textures.remove(this.reflectionKey)
  }
}
