import Phaser from 'phaser'
import type { Vector2 } from '@/domain/model'
import type { SnowTrailSegment } from '@/presentation/snowTrails'

const BRUSH = 'trackforge-snow-trail-brush-v1'
const POOL_LIMIT = 48

export interface SnowTrackSurface {
  readonly key: string
  paint(segment: SnowTrailSegment): void
  fade(): void
  flush(): void
  release(): void
}

interface Pool {
  readonly free: Phaser.Textures.DynamicTexture[]
  count: number
}
const pools = new WeakMap<Phaser.Textures.TextureManager, Pool>()

function acquire(manager: Phaser.Textures.TextureManager, pixels: number) {
  let pool = pools.get(manager)
  if (!pool) { pool = { free: [], count: 0 }; pools.set(manager, pool) }
  const existing = pool.free.pop()
  if (existing) {
    if (existing.width !== pixels || existing.height !== pixels) existing.setSize(pixels, pixels)
    return { texture: existing, pool }
  }
  if (pool.count >= POOL_LIMIT) throw new Error('Snow track texture pool exhausted')
  const texture = manager.addDynamicTexture('snow-trail-gpu-' + pool.count, pixels, pixels)
  if (!texture) throw new Error('Could not allocate GPU snow trail texture')
  pool.count++
  return { texture, pool }
}

function ensureBrush(manager: Phaser.Textures.TextureManager): void {
  if (manager.exists(BRUSH)) return
  const brush = manager.createCanvas(BRUSH, 64, 32)
  if (!brush) throw new Error('Could not create snow track brush')
  const context = brush.context
  context.fillStyle = '#ffffff'
  context.beginPath()
  context.roundRect(1, 1, 62, 30, 15)
  context.fill()
  brush.refresh()
}

/** Reuse framebuffer textures across chunk eviction and race restarts.
 * Phaser 4.2.1 leaks a constructor texture on create/remove (upstream #7379).
 * The manager-owned bounded pool lives for the game lifetime; release only
 * relinquishes the slot. Pending strokes are local until flush. */
function gpuSurface(manager: Phaser.Textures.TextureManager, pixels: number, size: number, origin: Vector2, night: boolean): SnowTrackSurface {
  ensureBrush(manager)
  const { texture, pool } = acquire(manager, pixels)
  const pending: SnowTrailSegment[] = []
  const scale = pixels / size
  let fresh = true
  let fades = 0
  return {
    key: texture.key,
    paint: segment => { pending.push(segment) },
    fade: () => { fades++ },
    flush: () => {
      if (fresh) { texture.clear(); fresh = false }
      for (const segment of pending) {
        const dx = segment.to.x - segment.from.x, dy = segment.to.y - segment.from.y
        const x = ((segment.from.x + segment.to.x) / 2 - origin.x) * scale
        const y = ((segment.from.y + segment.to.y) / 2 - origin.y) * scale
        const length = Math.hypot(dx, dy)
        const rotation = Math.atan2(dy, dx)
        const stamp = (width: number, tint: number, alpha: number): void => {
          texture.stamp(BRUSH, '__BASE', x, y, {
            rotation, tint, alpha, scaleX: (length + width) * scale / 62, scaleY: width * scale / 30,
          })
        }
        stamp(segment.width + 2, night ? 0xafc5db : 0xfafdff, night ? .13 : .28)
        stamp(segment.width, 0x577797, segment.strength * (night ? .7 : 1))
      }
      if (fades > 0) {
        texture.stamp('__WHITE', '__BASE', pixels / 2, pixels / 2, {
          scale: pixels / 4, alpha: 1 - .8 ** fades, blendMode: Phaser.BlendModes.ERASE,
        })
      }
      texture.render()
      pending.length = 0
      fades = 0
    },
    release: () => { pending.length = 0; pool.free.push(texture) },
  }
}

/** Retain the previous Canvas renderer on platforms without WebGL. */
function canvasSurface(manager: Phaser.Textures.TextureManager, key: string, pixels: number, size: number, origin: Vector2, night: boolean): SnowTrackSurface {
  const texture = manager.createCanvas(key, pixels, pixels)
  if (!texture) throw new Error('Could not create snow tire track chunk')
  const { context } = texture
  const scale = pixels / size
  return {
    key,
    paint: segment => {
      context.save()
      context.setTransform(scale, 0, 0, scale, -origin.x * scale, -origin.y * scale)
      context.lineCap = 'round'
      context.lineJoin = 'round'
      const stroke = (width: number, color: string): void => {
        context.lineWidth = width
        context.strokeStyle = color
        context.beginPath()
        context.moveTo(segment.from.x, segment.from.y)
        context.lineTo(segment.to.x, segment.to.y)
        context.stroke()
      }
      stroke(segment.width + 2, night ? 'rgba(175,197,219,.13)' : 'rgba(250,253,255,.28)')
      stroke(segment.width, 'rgba(87,119,151,' + segment.strength * (night ? .7 : 1) + ')')
      context.restore()
    },
    fade: () => {
      context.save()
      context.globalCompositeOperation = 'destination-out'
      context.fillStyle = 'rgba(0,0,0,.20)'
      context.fillRect(0, 0, pixels, pixels)
      context.restore()
    },
    flush: () => { texture.refresh() },
    release: () => { manager.remove(key) },
  }
}

export function createSnowTrackSurface(scene: Phaser.Scene, key: string, pixels: number, size: number, origin: Vector2, night: boolean): SnowTrackSurface {
  return scene.game.renderer.type === Phaser.WEBGL
    ? gpuSurface(scene.textures, pixels, size, origin, night)
    : canvasSurface(scene.textures, key, pixels, size, origin, night)
}
