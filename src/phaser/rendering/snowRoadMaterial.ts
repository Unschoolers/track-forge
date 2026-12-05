import type Phaser from 'phaser'
import snowUrl from '@/assets/weather/snow-deposits.png?url&no-inline'
import type { WeatherId } from '@/domain/race/weather'

const SNOW_DEPOSITS = 'weather-snow-deposits'

export function preloadSnowDeposits(scene: Phaser.Scene, weather: WeatherId | undefined): void {
  if (weather === 'snowstorm' && !scene.textures.exists(SNOW_DEPOSITS)) scene.load.image(SNOW_DEPOSITS, snowUrl)
}

export function snowDepositImage(scene: Phaser.Scene): CanvasImageSource {
  if (!scene.textures.exists(SNOW_DEPOSITS)) throw new Error('Snow deposit artwork is not loaded')
  return scene.textures.get(SNOW_DEPOSITS).getSourceImage() as CanvasImageSource
}
import type { GraphicsQuality } from '@/application/ports/storage'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { groundedRoadQuads, planWetRoadMask } from '@/presentation/wetRoadMask'
import { applyMaterial } from '@/presentation/surfaceMaterial'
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
      applyMaterial(context, 'snow', { x: 0, y: 0, width: plan.width, height: plan.height }, { night, surface: 'road', snowImage: snowDepositImage(scene) })
      context.restore()
      if (captureCoverage) this.coverage = createMaterialCoverage(plan, context.getImageData(0, 0, plan.width, plan.height).data)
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
