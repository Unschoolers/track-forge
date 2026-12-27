import type Phaser from 'phaser'
import { createRainRandom } from '@/presentation/raceWeather'
import { WORLD_RENDER_DEPTH } from './renderLayers'

const KEY = 'snow-spindrift'
const WIDTH = 256
const HEIGHT = 64

// A single shared texture of fine windblown filaments. Fade both ends so a
// gust can cross the camera without introducing a visible repeating seam.
function registerDrift(scene: Phaser.Scene): void {
  if (scene.textures.exists(KEY)) return
  const texture = scene.textures.createCanvas(KEY, WIDTH, HEIGHT)
  if (!texture) throw new Error('Unable to create snow gust texture')
  const ctx = texture.context
  const random = createRainRandom(0x539ff)
  const fade = ctx.createLinearGradient(0, 0, WIDTH, 0)
  fade.addColorStop(0, 'rgba(225,241,255,0)')
  fade.addColorStop(.58, '#f4fcff')
  fade.addColorStop(1, 'rgba(225,241,255,0)')
  ctx.strokeStyle = fade
  for (let i = 0; i < 110; i++) {
    const y = HEIGHT * (.13 + .74 * random())
    ctx.lineWidth = .4 + random() ** 3 * 10
    ctx.globalAlpha = .035 + random() * .09
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.bezierCurveTo(86, y - 13, 135, 20 + 19 * random(), WIDTH, y + 5)
    ctx.stroke()
  }
  texture.refresh()
}

export class SnowGusts {
  private readonly wisps: Phaser.GameObjects.Image[]

  constructor(scene: Phaser.Scene) {
    registerDrift(scene)
    this.wisps = Array.from({ length: 3 }, () =>
      scene.add.image(0, 0, KEY).setDepth(WORLD_RENDER_DEPTH.nightLight + .6))
  }

  render(camera: Phaser.Cameras.Scene2D.Camera, rotation: number, time: number): void {
    const scale = Math.max(camera.width, camera.height) / camera.zoom
    const cos = Math.cos(rotation)
    const sin = Math.sin(rotation)
    const cx = camera.scrollX + camera.width / 2
    const cy = camera.scrollY + camera.height / 2
    for (let index = 0; index < this.wisps.length; index++) {
      const sprite = this.wisps[index]
      if (!sprite) continue
      const phase = time * (.19 + .027 * index) + index * .37
      const t = phase % 1
      const x = (t - .5) * 1.65 * scale
      const y = (t - .5) * .35 * scale + Math.sin(Math.floor(phase) * 13 + index * 5) * camera.height * .35 / camera.zoom
      sprite.setPosition(cx + x * cos + y * sin, cy - x * sin + y * cos)
        .setRotation(.21 - rotation).setDisplaySize(.71 * scale, .063 * scale)
        .setAlpha(.26 * Math.sin(t * Math.PI))
    }
  }

  destroy(): void {
    for (const sprite of this.wisps) sprite.destroy()
  }
}
