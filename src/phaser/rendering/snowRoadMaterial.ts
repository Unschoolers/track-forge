import type Phaser from 'phaser'
import { getSnowDepositArt, getSnowGroundArt } from '@/presentation/environments/meadowBitmapArt'
import type { GraphicsQuality } from '@/application/ports/storage'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { groundedRoadQuads, planWetRoadMask, type MaskPlan } from '@/presentation/wetRoadMask'
import { applyMaterial, paintRoadSnowContactShadows } from '@/presentation/surfaceMaterial'
import { paintDaySnowRoad } from '@/presentation/environments/daySnowMaterials'
import { shoulderLandClip } from '@/presentation/environments/roadShoulder'
import type { RoadRibbonQuad } from '@/presentation/environments/roadRibbonQuads'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import { createMaterialCoverage } from '@/presentation/materialCoverage'
import type { Vector2 } from '@/domain/model'

const SIZE = { high: 1024, medium: 768, low: 512 } as const satisfies Record<GraphicsQuality, number>
let nextId = 0

interface SnowRoadOptions {
  readonly night: boolean
  readonly environment: TrackEnvironmentId
  readonly captureCoverage: boolean
}

function clipRoad(context: CanvasRenderingContext2D, quads: readonly RoadRibbonQuad[], geometry: TrackGeometry, plan: MaskPlan, night: boolean): void {
  context.setTransform(plan.width / plan.extent.x, 0, 0, plan.height / plan.extent.y,
    -plan.origin.x * plan.width / plan.extent.x, -plan.origin.y * plan.height / plan.extent.y)
  const land = night ? undefined : shoulderLandClip(geometry)
  if (land) context.clip(land, 'evenodd')
  context.beginPath()
  for (const { road: [a, b, c, d] } of quads) {
    context.moveTo(a.x, a.y)
    context.lineTo(b.x, b.y)
    context.lineTo(c.x, c.y)
    context.lineTo(d.x, d.y)
    context.closePath()
  }
  context.clip()
}

function paintSnowRoad(context: CanvasRenderingContext2D, quads: readonly RoadRibbonQuad[], plan: MaskPlan,
  geometry: TrackGeometry, { night, environment, captureCoverage }: SnowRoadOptions) {
  context.save()
  clipRoad(context, quads, geometry, plan, night)
  if (!night) paintDaySnowRoad(context, quads, getSnowGroundArt(false), { ...plan, environment })
  context.resetTransform()
  const area = { x: 0, y: 0, width: plan.width, height: plan.height }
  const options = { night, surface: 'road' as const, snowImage: getSnowDepositArt() }
  context.globalAlpha = night ? 1 : .46
  applyMaterial(context, 'snow', area, options)
  const coverage = captureCoverage
    ? createMaterialCoverage(plan, context.getImageData(0, 0, plan.width, plan.height).data)
    : undefined
  paintRoadSnowContactShadows(context, area, options)
  context.restore()
  return coverage
}

/** A single scene-owned, static mask. */
export class SnowRoadMaterial {
  private readonly key?: string
  private readonly image?: Phaser.GameObjects.Image
  readonly coverage: (point: Vector2) => number = () => 0

  constructor(private readonly scene: Phaser.Scene, geometry: TrackGeometry, quality: GraphicsQuality, options: SnowRoadOptions) {
    const quads = groundedRoadQuads(geometry).filter(quad => options.night || quad.surface !== 'ice')
    const plan = planWetRoadMask(quads, SIZE[quality])
    if (!plan) return
    const key = `weather-snow-road-${++nextId}`
    const texture = scene.textures.createCanvas(key, plan.width, plan.height)
    if (!texture) throw new Error('Could not create snow road material')
    try {
      const coverage = paintSnowRoad(texture.context, quads, plan, geometry, options)
      if (coverage) this.coverage = coverage
      texture.refresh()
      this.image = scene.add.image(plan.origin.x + plan.extent.x / 2, plan.origin.y + plan.extent.y / 2, key)
        .setDisplaySize(plan.extent.x, plan.extent.y).setDepth(WORLD_RENDER_DEPTH.road + .3)
      this.key = key
    } catch (error) {
      scene.textures.remove(key)
      throw error
    }
  }

  destroy(): void {
    this.image?.destroy()
    if (this.key) this.scene.textures.remove(this.key)
  }
}
