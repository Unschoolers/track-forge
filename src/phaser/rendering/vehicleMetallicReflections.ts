import type Phaser from 'phaser'
import type { FinishStyle } from '@/presentation/metallicVehicleFinish'
import { createVehiclePaintContext } from '@/presentation/vehiclePaintArt'
import { vehicleMetallicFragment } from './vehicleMetallicShader'

const MASK_WIDTH = 192

export interface MetallicReflectionLight {
  readonly angle: number
  readonly strength: number
  readonly night: boolean
  readonly dynamic: boolean
}

interface Reflection {
  readonly shader: Phaser.GameObjects.Shader
  readonly direction: [number, number]
  readonly illumination: { strength: number; bands: number[]; material: number[] }
  key: string
}

/** A shared mask per paint and a pooled, body-sized shader for each visible car. */
export class VehicleMetallicReflections {
  private readonly textures = new Map<string, { key: string; style: FinishStyle }>()
  private readonly reflections: Reflection[] = []
  private used = 0

  constructor(private readonly scene: Phaser.Scene, private readonly light: MetallicReflectionLight) {}

  stage(paintKey: string, mask: HTMLCanvasElement, style: FinishStyle): void {
    const key = `${paintKey}-reflection`
    const height = Math.max(1, Math.round(mask.height * MASK_WIDTH / mask.width))
    const reducedMask = createVehiclePaintContext(MASK_WIDTH, height)
    reducedMask.drawImage(mask, 0, 0, MASK_WIDTH, height)
    if (!this.scene.textures.addCanvas(key, reducedMask.canvas)) throw new Error(`Could not register metallic paint mask: ${paintKey}`)
    this.textures.set(paintKey, { key, style })
  }

  beginFrame(): void { this.used = 0 }

  draw(paintKey: string, body: Phaser.GameObjects.Image, depth: number, alpha = 1): void {
    const texture = this.textures.get(paintKey)
    if (!texture) return
    const { key, style } = texture
    let item = this.reflections[this.used++]
    if (!item) {
      const direction: [number, number] = [1, 0]
      const illumination = { strength: this.light.strength * alpha, bands: [...style.bands], material: [...style.material] }
      const shader = this.scene.add.shader({
        name: 'trackforge-metallic-paint', fragmentSource: vehicleMetallicFragment,
        setupUniforms: (setUniform: (name: string, value: number | number[]) => void) => {
          setUniform('paintMask', 0)
          setUniform('lightDirection', direction)
          setUniform('aspect', shader.width / shader.height)
          setUniform('strength', illumination.strength)
          setUniform('night', Number(this.light.night))
          setUniform('finishBands', illumination.bands)
          setUniform('finishMaterial', illumination.material)
        },
      }, body.x, body.y, body.displayWidth, body.displayHeight, [key])
      item = { shader, direction, key, illumination }
      this.reflections.push(item)
    }
    if (item.key !== key) {
      item.shader.setTextures([key])
      item.key = key
      item.illumination.bands = [...style.bands]
      item.illumination.material = [...style.material]
    }
    item.illumination.strength = this.light.strength * alpha
    const angle = this.light.angle - body.rotation
    item.direction[0] = Math.cos(angle)
    item.direction[1] = Math.sin(angle)
    item.shader.setDepth(depth).setSize(body.displayWidth, body.displayHeight)
      .setOrigin(body.originX, body.originY).setPosition(body.x, body.y)
      .setRotation(body.rotation).setVisible(true)
  }

  endFrame(): void {
    for (let i = this.used; i < this.reflections.length; i++) this.reflections[i]?.shader.setVisible(false)
  }

  destroy(): void {
    for (const item of this.reflections.splice(0)) item.shader.destroy()
    for (const { key } of this.textures.values()) this.scene.textures.remove(key)
    this.textures.clear()
  }
}
