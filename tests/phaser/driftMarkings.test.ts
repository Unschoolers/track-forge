import type Phaser from 'phaser'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createDriftCourse, DRIFT_HALF_WIDTH } from '@/domain/race/driftCourse'
import { road, street } from '@/domain/race/driftLayouts'
import { DriftMarkings } from '@/phaser/rendering/driftMarkings'
import { groundViewportBounds } from '@/presentation/environments/groundTexture'

const { prepare, paint } = vi.hoisted(() => {
  const paint = vi.fn()
  return { paint, prepare: vi.fn(() => paint) }
})

vi.mock('@/presentation/driftLot', () => ({ lot: prepare }))

const phone = { centerX: 0, centerY: -300, width: 844, height: 390, zoom: 1.2, rotation: Math.PI / 4 }

function markingFixture(x1: number, x2: number) {
  const context = { clearRect: vi.fn(), save: vi.fn(), restore: vi.fn(), setTransform: vi.fn() }
  const texture = { getContext: () => context, setSize: vi.fn().mockReturnThis(), refresh: vi.fn() }
  const sprite = {
    setOrigin: vi.fn().mockReturnThis(), setDepth: vi.fn().mockReturnThis(),
    setPosition: vi.fn<(x: number, y: number) => unknown>().mockReturnThis(),
    setScale: vi.fn().mockReturnThis(), destroy: vi.fn(),
    visible: true,
    setVisible(value: boolean) { this.visible = value; return this },
  }
  const textures = { createCanvas: vi.fn((_key: string, _width: number, _height: number) => texture), remove: vi.fn() }
  const scene = { textures, add: { image: vi.fn(() => sprite) } }
  const markings = new DriftMarkings(scene as unknown as Phaser.Scene, 'test-drift')
  const path = road({ routeKind: 'point-to-point', points: street([{ x: x1, y: -300 }, { x: x2, y: -300 }]), laps: 1, seconds: 120 })
  markings.setCourse(path, createDriftCourse(path, 1))
  return { markings, context, textures, texture, sprite, path }
}

describe('Drift markings raster', () => {
  beforeEach(() => vi.clearAllMocks())

  it('keeps a complete translated course in one raster across pans over the former lot edge', () => {
    const { markings, textures, texture, sprite, path } = markingFixture(1_200, 2_350)
    markings.render({ ...phone, centerX: 1_200 })
    const [left, top] = sprite.setPosition.mock.lastCall ?? [NaN, NaN]
    expect(left).toBeLessThan(1_200)
    expect(top).toBeLessThan(-300)
    expect(prepare).toHaveBeenCalledWith(path, expect.objectContaining({ closed: false }), undefined, undefined)
    markings.render({ ...phone, centerX: 2_350, rotation: Math.PI / 2 })
    expect(sprite.visible).toBe(true)
    expect(textures.createCanvas).toHaveBeenCalledTimes(1)
    expect(texture.refresh).toHaveBeenCalledTimes(1)
    expect(paint).toHaveBeenCalledTimes(1)
    markings.destroy()
    expect(sprite.destroy).toHaveBeenCalledTimes(1)
    expect(textures.remove).toHaveBeenCalledExactlyOnceWith('test-drift')
  })

  it('bounds a large course raster and repaints only after its rotating view leaves the padding', () => {
    const { markings, textures, texture, context, sprite } = markingFixture(-45_000, 45_000)
    const start = { ...phone, centerX: -44_000 }
    markings.render(start)
    const [, width, height] = textures.createCanvas.mock.calls[0] ?? ['', 0, 0]
    expect(width).toBeGreaterThan(0)
    expect(width).toBeLessThanOrEqual(2_048)
    expect(height).toBeGreaterThan(0)
    expect(height).toBeLessThan(512)
    expect(context.setTransform).toHaveBeenCalledWith(1, 0, 0, 1, expect.any(Number), expect.any(Number))
    const [left, top] = sprite.setPosition.mock.lastCall ?? [NaN, NaN]
    const visible = groundViewportBounds(start)
    expect(left).toBeLessThan(visible.left)
    expect(top).toBeLessThan(start.centerY - DRIFT_HALF_WIDTH)
    expect(left + width).toBeGreaterThan(visible.right)
    expect(top + height).toBeGreaterThan(start.centerY + DRIFT_HALF_WIDTH)
    for (const offset of [30, 60, 120, 240]) markings.render({ ...start, centerX: start.centerX + offset })
    expect(paint).toHaveBeenCalledTimes(1)
    markings.render({ ...start, centerX: 44_000 })
    expect(sprite.setPosition.mock.lastCall?.[0]).toBeGreaterThan(43_000)
    expect(textures.createCanvas).toHaveBeenCalledTimes(1)
    expect(texture.refresh).toHaveBeenCalledTimes(2)
    expect(prepare).toHaveBeenCalledTimes(1)
    markings.render({ ...start, centerX: 44_000, centerY: 10_000 })
    expect(sprite.visible).toBe(false)
    markings.render({ ...start, centerX: 44_000 })
    expect(sprite.visible).toBe(true)
    expect(texture.refresh).toHaveBeenCalledTimes(2)
  })

  it('fits an entire large course at overview zoom and regenerates detail when zoomed in', () => {
    const { markings, textures, texture, context } = markingFixture(-45_000, 45_000)
    markings.render({ ...phone, zoom: .005 })
    expect(context.setTransform).toHaveBeenLastCalledWith(.005, 0, 0, .005, expect.any(Number), expect.any(Number))
    markings.render(phone)
    expect(context.setTransform).toHaveBeenLastCalledWith(1, 0, 0, 1, expect.any(Number), expect.any(Number))
    expect(textures.createCanvas).toHaveBeenCalledTimes(1)
    expect(texture.refresh).toHaveBeenCalledTimes(2)
  })
})
