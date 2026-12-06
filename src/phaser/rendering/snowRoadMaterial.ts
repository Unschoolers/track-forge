import type Phaser from 'phaser'
import { getSnowDepositArt } from '@/presentation/environments/meadowBitmapArt'
import type { GraphicsQuality } from '@/application/ports/storage'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { groundedRoadQuads, planWetRoadMask } from '@/presentation/wetRoadMask'
import { applyMaterial, paintRoadSnowContactShadows } from '@/presentation/surfaceMaterial'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import { createMaterialCoverage } from '@/presentation/materialCoverage'
import type { Vector2 } from '@/domain/model'

const SIZE = { high: 1024, medium: 768, low: 512 } as const satisfies Record<GraphicsQuality, number>
let nextId = 0

/** A single scene-owned, static mask. No per-frame snow accumulation or uploads. */
export class SnowRoadMaterial {
  private readonly key?: string
  private readonly image?: Phaser.GameObjects.Image
  readonly coverage: (point: Vector2) => number = () => 0

  constructor(private readonly scene: Phaser.Scene, geometry: TrackGeometry, quality: GraphicsQuality, night: boolean, captureCoverage = false) {
    const quads = groundedRoadQuads(geometry)
    const plan = planWetRoadMask(quads, SIZE[quality])
    if (!plan) return
    const key = 'weather-snow-road-' + ++nextId
    const texture = scene.textures.createCanvas(key, plan.width, plan.height)
    if (!texture) throw new Error('Could not create snow road material')
    try {
      const context = texture.context
      const sx = plan.width / plan.extent.x, sy = plan.height / plan.extent.y
      context.save()
      context.beginPath()
      for (const quad of quads) {
        const [a, b, c, d] = quad.road
        context.moveTo((a.x - plan.origin.x) * sx, (a.y - plan.origin.y) * sy)
        for (const p of [b, c, d]) context.lineTo((p.x - plan.origin.x) * sx, (p.y - plan.origin.y) * sy)
        context.closePath()
      }
      context.clip()
      const area = { x: 0, y: 0, width: plan.width, height: plan.height }
      const options = { night, surface: 'road' as const, snowImage: getSnowDepositArt() }
      applyMaterial(context, 'snow', area, options)
      if (captureCoverage) this.coverage = createMaterialCoverage(plan, context.getImageData(0, 0, plan.width, plan.height).data)
      paintRoadSnowContactShadows(context, area, options)
      context.restore()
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
