import Phaser from 'phaser'
import type { GraphicsQuality } from '@/application/ports/storage'
import { weatherDefinition, type WeatherId } from '@/domain/race/weather'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { ZoneItem } from '@/presentation/environments/zoneItem'
import type { Vector2 } from '@/domain/model'
import { colorFromHex } from '@/presentation/environments/bitmapTerrainPalette'
import { mixChannel } from '@/presentation/environments/roadBlendColor'
import type { RoadRibbonQuad } from '@/presentation/environments/roadRibbonQuads'
import { roadSurfaceBlendWeight, type RoadSurfaceBlend } from '@/presentation/environments/roadSurfaceBlend'
import { groundedRoadQuads, planWetRoadMask, wetRoadQuads, type MaskPlan } from '@/presentation/wetRoadMask'
import { fillRoadPolygon, shoulderLandClip } from '@/presentation/environments/roadShoulder'
import { buildLampLights, buildLampPosts } from './lampPostRenderer'
import { createWetLampReflectionTexture } from './wetLampReflectionTexture'
import type { VehicleLightTransform } from './vehicleRenderer'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import { WET_SURFACE, wetRoadFragment } from './wetRoadShader'
import { createPuddleReflectionTexture, type ReflectionTrack } from './puddleReflectionTexture'
import meadow from '@/assets/normal-maps/environments/meadow/roads.png?url&no-inline'
import desert from '@/assets/normal-maps/environments/desert/roads.png?url&no-inline'
import cityscape from '@/assets/normal-maps/environments/cityscape/roads.png?url&no-inline'
import kidsRoom from '@/assets/normal-maps/environments/kids-room/roads.png?url&no-inline'

const NORMALS = { grass: meadow, desert, cityscape, 'kids-room': kidsRoom } satisfies Record<TrackEnvironmentId, string>
const normalKey = (environment: TrackEnvironmentId) => `weather-road-normal-${environment}`
const QUALITY = {
  high: { maskSize: 2048, reflectionSize: 1024, vehicles: 8 },
  medium: { maskSize: 1024, reflectionSize: 512, vehicles: 4 },
  low: { maskSize: 512, reflectionSize: 0, vehicles: 0 },
} as const

type Light = [number, number, number, number]
const noLight = (): Light => [0, 0, 0, 0]
const NIGHT_VEHICLE_REFLECTION = {
  head: { offset: 29, radius: 48, strength: .92 },
  tail: { offset: -24, radius: 45, strength: -.77, braking: -.98 },
} as const
const DAMP_FALLBACK = { street: '#293f50', dirt: '#493525', ice: '#7290a1' } as const
const VERGE_FALLBACK = { grass: '#202417', desert: '#493525', cityscape: '#101a23', 'kids-room': '#302035' } as const
const MIDPOINT = .5
const CHANNEL_MAX = 255
const MIN_SEGMENT_LENGTH = .001
let maskId = 0

export function preloadWetRoadNormal(scene: Phaser.Scene, environment: TrackEnvironmentId, weather: WeatherId | undefined, quality: GraphicsQuality): void {
  if (weatherDefinition(weather).roadWetness <= 0 || quality === 'low' || scene.game.renderer.type !== Phaser.WEBGL) return
  const key = normalKey(environment)
  if (!scene.textures.exists(key)) scene.load.image(key, NORMALS[environment])
}

// Adjacent ribbon quads share the same two cross-section points by identity.
// Do not extend a filtered mask into a bridge, another arm or a dry section.
function sharedCoverage(previous: RoadRibbonQuad | undefined, quad: RoadRibbonQuad, texel: number): number {
  return previous?.road[1] === quad.road[0] ? texel : 0
}

function paintWetVerges(context: CanvasRenderingContext2D, quads: readonly RoadRibbonQuad[], land: Path2D | undefined, color: string, coverage: number): void {
  context.save()
  if (land) context.clip(land, 'evenodd')
  context.fillStyle = color
  let previous: RoadRibbonQuad | undefined
  for (const quad of quads) {
    fillRoadPolygon(context, quad.edge, quad, sharedCoverage(previous, quad, coverage))
    previous = quad
  }
  context.restore()
}

interface WetMaskPaint {
  readonly color: string
  readonly erase?: readonly [number, number, number]
}

function blendedDampColor({ before, after }: RoadSurfaceBlend, weight: number): string {
  const [r, g, b] = colorFromHex(DAMP_FALLBACK[before])
  const [nextR, nextG, nextB] = colorFromHex(DAMP_FALLBACK[after])
  return `rgb(${mixChannel(r, nextR, weight)},${mixChannel(g, nextG, weight)},${mixChannel(b, nextB, weight)})`
}

/** Asphalt and non-asphalt select separate shader branches. Fade mask
 * coverage at that boundary while preserving both encoded surface IDs. */
export function wetRoadMaskPaint(quad: RoadRibbonQuad, fallback: boolean): WetMaskPaint | undefined {
  const dx = quad.to.x - quad.from.x, dy = quad.to.y - quad.from.y
  const length = Math.hypot(dx, dy)
  if (length <= MIN_SEGMENT_LENGTH) return undefined
  const r = Math.round((dx / length * MIDPOINT + MIDPOINT) * CHANNEL_MAX)
  const g = Math.round((dy / length * MIDPOINT + MIDPOINT) * CHANNEL_MAX)
  const { surface, blend } = quad
  const color = fallback ? DAMP_FALLBACK[surface] : `rgb(${r},${g},${WET_SURFACE[surface]})`
  if (!blend) return { color }
  const span = quad.to.distance - quad.from.distance
  const weight = roadSurfaceBlendWeight(blend, span * MIDPOINT)
  if (blend.before === 'street' || blend.after === 'street') {
    const erase = (mix: number) => 1 - Math.abs(1 - mix / MIDPOINT)
    return { color, erase: [erase(roadSurfaceBlendWeight(blend, 0)), erase(weight), erase(roadSurfaceBlendWeight(blend, span))] }
  }
  const finish = mixChannel(WET_SURFACE[blend.before], WET_SURFACE[blend.after], weight)
  return { color: fallback ? blendedDampColor(blend, weight) : `rgb(${r},${g},${finish})` }
}

function eraseWetMaskJoin(context: CanvasRenderingContext2D, quad: RoadRibbonQuad, [start, middle, end]: NonNullable<WetMaskPaint['erase']>, coverage: number): void {
  const gradient = context.createLinearGradient(quad.from.x, quad.from.y, quad.to.x, quad.to.y)
  gradient.addColorStop(0, `rgba(0,0,0,${start})`)
  gradient.addColorStop(MIDPOINT, `rgba(0,0,0,${middle})`)
  gradient.addColorStop(1, `rgba(0,0,0,${end})`)
  context.save()
  context.globalCompositeOperation = 'destination-out'
  context.fillStyle = gradient
  fillRoadPolygon(context, quad.road, quad, coverage)
  context.restore()
}

function paintMask(context: CanvasRenderingContext2D, quads: readonly RoadRibbonQuad[], plan: MaskPlan,
  { daylight, fallback }: { daylight: { land: Path2D | undefined } | undefined; fallback: TrackEnvironmentId | undefined }): void {
  const sx = plan.width / plan.extent.x, sy = plan.height / plan.extent.y
  context.setTransform(sx, 0, 0, sy, -plan.origin.x * sx, -plan.origin.y * sy)
  // At mask resolution, a narrow transparent seam can decode as a different
  // wet finish. Cover one texel, only between adjacent painted samples.
  const texel = 1 / Math.min(sx, sy)
  let previous: RoadRibbonQuad | undefined
  if (daylight) paintWetVerges(context, quads, daylight.land, fallback ? VERGE_FALLBACK[fallback] : `rgb(0,0,${WET_SURFACE.verge})`, texel)
  for (const quad of quads) {
    const paint = wetRoadMaskPaint(quad, fallback !== undefined)
    if (!paint) continue
    context.fillStyle = paint.color
    const coverage = sharedCoverage(previous, quad, texel)
    fillRoadPolygon(context, quad.road, quad, coverage)
    if (paint.erase) eraseWetMaskJoin(context, quad, paint.erase, coverage)
    previous = quad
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

function hasWetShader(scene: Phaser.Scene, quality: GraphicsQuality, environment: TrackEnvironmentId): boolean {
  if (quality === 'low' || scene.game.renderer.type !== Phaser.WEBGL) return false
  if (scene.textures.exists(normalKey(environment))) return true
  console.warn(`Missing bundled wet road normal map: ${environment}. Using the static wet finish for this race.`)
  return false
}

/** One native shader over a bounded world-space mask, not one shader per
 * tile. Existing road atlases, material caches and gameplay stay untouched. */
export class WetRoadMaterial {
  private readonly maskKey: string | undefined
  private readonly reflectionKey: string | undefined
  private readonly lampReflectionKey: string | undefined
  private readonly shader: Phaser.GameObjects.Shader | undefined
  private readonly fallback: Phaser.GameObjects.Image | undefined
  private readonly config: typeof QUALITY[GraphicsQuality]
  private readonly lights: Light[]
  private readonly viewAxis: [number, number] = [0, 1]
  private elapsed = 0
  private flash = 0

  private readonly night: boolean
  private readonly wetness: number

  constructor(private readonly scene: Phaser.Scene, geometry: TrackGeometry, environment: TrackEnvironmentId,
    { quality, night, wetness, track, zoneItems }: {
      quality: GraphicsQuality; night: boolean; wetness: number
      track?: ReflectionTrack | undefined
      zoneItems?: readonly ZoneItem[] | undefined
    }) {
    this.night = night
    this.wetness = wetness
    const useShader = hasWetShader(scene, quality, environment)
    this.config = QUALITY[useShader ? quality : 'low']
    this.lights = Array.from({ length: this.config.vehicles }, noLight)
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
    this.reflectionKey = track ? createPuddleReflectionTexture(scene, `${key}-reflection`, plan, { geometry, track, zoneItems, environment, night, maxSize: this.config.reflectionSize }) : undefined
    this.lampReflectionKey = night ? createWetLampReflectionTexture(scene, `${key}-lamps`, plan, buildLampLights(buildLampPosts(geometry)), this.config.reflectionSize) : undefined
    const textures = [key, normalKey(environment)]
    if (this.reflectionKey) textures.push(this.reflectionKey)
    if (this.lampReflectionKey) textures.push(this.lampReflectionKey)
    const size = [plan.extent.x, plan.extent.y]
    const origin = [plan.origin.x, plan.origin.y]
    this.shader = scene.add.shader({
      name: `trackforge-wet-road-${quality}-${environment}-${night ? 'night' : 'day'}`,
      fragmentSource: wetRoadFragment(quality === 'high', this.lights.length, !!this.reflectionKey, environment, { night, lampReflection: !!this.lampReflectionKey }),
      setupUniforms: (setUniform: (name: string, value: number | number[]) => void) => {
        setUniform('roadMask', 0); setUniform('roadNormals', 1)
        if (this.reflectionKey) setUniform('sceneryReflection', 2)
        if (this.lampReflectionKey) setUniform('lampReflection', this.reflectionKey ? 3 : 2)
        setUniform('worldOrigin', origin); setUniform('worldExtent', size)
        setUniform('viewAxis', this.viewAxis); setUniform('time', this.elapsed)
        setUniform('wetness', this.wetness)
        setUniform('flash', this.flash)
        for (const [i, light] of this.lights.entries()) setUniform(`light${i}`, light)
      },
    }, x, y, plan.extent.x, plan.extent.y, textures).setDepth(depth)
  }

  render(rotation: number, { elapsed, flash, vehicles }: { elapsed: number; flash: number; vehicles: readonly VehicleLightTransform[] }): void {
    if (!this.shader) return
    this.elapsed = elapsed
    this.flash = flash
    this.viewAxis[0] = Math.sin(rotation); this.viewAxis[1] = Math.cos(rotation)
    const dynamic = wetVehicleLights(vehicles, this.config.vehicles, this.night)
    for (let i = 0; i < this.config.vehicles; i++) this.lights[i] = dynamic[i] ?? noLight()
  }

  destroy(): void {
    this.shader?.destroy()
    this.fallback?.destroy()
    if (this.maskKey) this.scene.textures.remove(this.maskKey)
    if (this.reflectionKey) this.scene.textures.remove(this.reflectionKey)
    if (this.lampReflectionKey) this.scene.textures.remove(this.lampReflectionKey)
  }
}
