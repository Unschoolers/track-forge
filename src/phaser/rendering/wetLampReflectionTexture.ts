import type Phaser from 'phaser'
import type { MaskPlan } from '@/presentation/wetRoadMask'
import type { LampLight } from './lampPostRenderer'

const REFLECTION = {
  roadFraction: .62, radius: 92, strength: .88, edgeStart: .28, edgeEnd: .87,
  wide: .20, narrow: .11, spread: .38, coreStart: .014, coreEnd: .56,
  shoulder: .21, core: .79,
} as const
const MIDPOINT = .5
const RGBA_STRIDE = 4
const ALPHA_CHANNEL = 3
const OPAQUE = 255
let cachedStamp: HTMLCanvasElement | undefined

function smoothstep(min: number, max: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - min) / (max - min)))
  return t * t * (3 - 2 * t)
}

/** The existing night reflection profile before road grain and puddle breakup. */
export function lampReflectionAlpha(along: number, side: number): number {
  const { edgeStart, edgeEnd, wide, narrow, spread, coreStart, coreEnd, shoulder, core, strength } = REFLECTION
  const edge = 1 - smoothstep(edgeStart, edgeEnd, along)
  const width = wide + (narrow - wide) * along
  const outer = 1 - smoothstep(width * spread, width, side)
  const inner = 1 - smoothstep(coreStart, width * coreEnd, side)
  return edge * outer * (shoulder + inner * core) * strength
}

function reflectionStamp(): HTMLCanvasElement {
  if (cachedStamp) return cachedStamp
  const stamp = document.createElement('canvas')
  stamp.width = REFLECTION.radius * 2
  stamp.height = Math.ceil(REFLECTION.radius * REFLECTION.wide) * 2
  const context = stamp.getContext('2d')
  if (!context) throw new Error('Could not create wet lamp reflection stamp')
  const image = context.createImageData(stamp.width, stamp.height)
  image.data.fill(OPAQUE)
  for (let y = 0; y < stamp.height; y++) {
    const side = Math.abs(y + MIDPOINT - stamp.height * MIDPOINT) / REFLECTION.radius
    for (let x = 0; x < stamp.width; x++) {
      const along = Math.abs(x + MIDPOINT - stamp.width * MIDPOINT) / REFLECTION.radius
      image.data[(y * stamp.width + x) * RGBA_STRIDE + ALPHA_CHANNEL] = Math.round(OPAQUE * lampReflectionAlpha(along, side))
    }
  }
  context.putImageData(image, 0, 0)
  cachedStamp = stamp
  return stamp
}

function paintLamp(context: CanvasRenderingContext2D, lamp: LampLight, stamp: HTMLCanvasElement): void {
  const x = lamp.fixture.x + (lamp.center.x - lamp.fixture.x) * REFLECTION.roadFraction
  const y = lamp.fixture.y + (lamp.center.y - lamp.fixture.y) * REFLECTION.roadFraction
  context.save()
  context.translate(x, y)
  // The lamp points across the road; stretch the wet streak along its tangent.
  context.rotate(lamp.angle + Math.PI * MIDPOINT)
  context.drawImage(stamp, -stamp.width * MIDPOINT, -stamp.height * MIDPOINT)
  context.restore()
}

/** Bake every grounded streetlamp once, independently of player/camera position. */
export function createWetLampReflectionTexture(scene: Phaser.Scene, key: string, plan: MaskPlan,
  lamps: readonly LampLight[], maxSize: number): string | undefined {
  const grounded = lamps.filter(lamp => !lamp.bridge)
  if (!grounded.length) return undefined
  const stamp = reflectionStamp()
  const scale = Math.min(1, maxSize / Math.max(plan.width, plan.height))
  const width = Math.max(1, Math.floor(plan.width * scale))
  const height = Math.max(1, Math.floor(plan.height * scale))
  const texture = scene.textures.createCanvas(key, width, height)
  if (!texture) throw new Error('Could not create wet lamp reflection texture')
  const context = texture.context
  const sx = width / plan.extent.x, sy = height / plan.extent.y
  context.setTransform(sx, 0, 0, sy, -plan.origin.x * sx, -plan.origin.y * sy)
  context.globalCompositeOperation = 'lighter'
  for (const lamp of grounded) paintLamp(context, lamp, stamp)
  texture.refresh()
  return key
}
