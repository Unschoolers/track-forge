import { describe, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { TIRE_TRAIL_PROFILES } from '@/presentation/tireTrailMaterials'
import { createSnowTrackSurface, prepareSnowTrackSurfaces, SNOW_TRACK_POOL_LIMIT } from '@/phaser/rendering/snowTrackSurface'

vi.mock('phaser', () => ({ default: { WEBGL: 2, BlendModes: { ERASE: 17 } } }))

const segment = { from: { x: 10, y: 20 }, to: { x: 30, y: 20 }, width: 4, strength: .45 }

describe('GPU snow track surfaces', () => {
  function gpuScene(failOnceAt?: number) {
    const textures: { key: string; width: number; height: number; setSize: ReturnType<typeof vi.fn> }[] = []
    const manager = {
      exists: vi.fn(() => true),
      addDynamicTexture: vi.fn((key: string, width: number, height: number) => {
        if (textures.length === failOnceAt) {
          failOnceAt = undefined
          return null
        }
        const texture = { key, width, height, setSize: vi.fn() }
        texture.setSize.mockImplementation((w: number, h: number) => { texture.width = w; texture.height = h })
        textures.push(texture)
        return texture
      }),
      createCanvas: vi.fn(),
      remove: vi.fn(),
    }
    const scene = { game: { renderer: { type: 2 } }, textures: manager } as unknown as Phaser.Scene
    return { scene, manager, textures }
  }

  it('prepares the full pool once and reuses released leases without resizing active textures', () => {
    const { scene, manager, textures } = gpuScene()
    prepareSnowTrackSurfaces(scene, 128)
    expect(manager.addDynamicTexture).toHaveBeenCalledTimes(SNOW_TRACK_POOL_LIMIT)
    const first = createSnowTrackSurface(scene, 'first', 128, { size: 256, origin: { x: 0, y: 0 }, night: false })
    prepareSnowTrackSurfaces(scene, 128)
    expect(manager.addDynamicTexture).toHaveBeenCalledTimes(SNOW_TRACK_POOL_LIMIT)
    prepareSnowTrackSurfaces(scene, 256)
    const high = createSnowTrackSurface(scene, 'high', 256, { size: 256, origin: { x: 0, y: 0 }, night: false })
    expect(high.key).not.toBe(first.key)
    expect(textures.find(texture => texture.key === first.key)?.width).toBe(128)
    expect(textures.find(texture => texture.key === first.key)?.setSize).not.toHaveBeenCalled()
    expect(textures.filter(texture => texture.setSize.mock.calls.length)).toHaveLength(SNOW_TRACK_POOL_LIMIT - 1)
    first.release()
    const reused = createSnowTrackSurface(scene, 'again', 128, { size: 256, origin: { x: 0, y: 0 }, night: false })
    expect(reused.key).toBe(first.key)
    expect(manager.addDynamicTexture).toHaveBeenCalledTimes(SNOW_TRACK_POOL_LIMIT)
    reused.release()
    high.release()
    prepareSnowTrackSurfaces(scene, 256)
    expect(manager.addDynamicTexture).toHaveBeenCalledTimes(SNOW_TRACK_POOL_LIMIT)
  })

  it('retains successful allocations when preparation fails and retries without duplicate keys', () => {
    const { scene, textures } = gpuScene(1)
    expect(() => prepareSnowTrackSurfaces(scene, 128)).toThrow('Could not allocate GPU snow trail texture')
    prepareSnowTrackSurfaces(scene, 128)
    expect(textures).toHaveLength(SNOW_TRACK_POOL_LIMIT)
    expect(new Set(textures.map(texture => texture.key)).size).toBe(SNOW_TRACK_POOL_LIMIT)
  })

  it('rejects requests beyond the shared pool capacity', () => {
    const { scene, manager } = gpuScene()
    prepareSnowTrackSurfaces(scene, 128)
    const leases = Array.from({ length: SNOW_TRACK_POOL_LIMIT }, (_, index) =>
      createSnowTrackSurface(scene, String(index), 128, { size: 256, origin: { x: 0, y: 0 }, night: false }))
    expect(() => createSnowTrackSurface(scene, 'overflow', 128, { size: 256, origin: { x: 0, y: 0 }, night: false }))
      .toThrow('Snow track texture pool exhausted')
    expect(manager.addDynamicTexture).toHaveBeenCalledTimes(SNOW_TRACK_POOL_LIMIT)
    for (const lease of leases) lease.release()
  })

  it('leaves Canvas rendering untouched during preparation', () => {
    const createCanvas = vi.fn()
    const scene = { game: { renderer: { type: 1 } }, textures: { createCanvas } } as unknown as Phaser.Scene
    prepareSnowTrackSurfaces(scene, 128)
    expect(createCanvas).not.toHaveBeenCalled()
  })

  it('buffers strokes and fade, clears recycled textures and does not upload canvases', () => {
    const texture = { key: 'gpu', width: 256, height: 256, clear: vi.fn(), stamp: vi.fn(), render: vi.fn(), setSize: vi.fn() }
    const manager = { exists: vi.fn(() => true), addDynamicTexture: vi.fn(() => texture), createCanvas: vi.fn(), remove: vi.fn() }
    const scene = { game: { renderer: { type: 2 } }, textures: manager } as unknown as Phaser.Scene
    const surface = createSnowTrackSurface(scene, 'first', 256, { size: 256, origin: { x: 0, y: 0 }, night: false })
    surface.paint(segment)
    surface.fade()
    expect(texture.stamp).not.toHaveBeenCalled()
    surface.flush()
    expect(texture.clear).toHaveBeenCalledOnce()
    expect(texture.stamp).toHaveBeenCalledTimes(3)
    expect(texture.stamp).toHaveBeenLastCalledWith('__WHITE', '__BASE', 128, 128, expect.objectContaining({ alpha: expect.closeTo(.2), blendMode: 17 }))
    expect(texture.render).toHaveBeenCalledOnce()
    surface.paint(segment) // Eviction before flush must discard this command.
    surface.release()
    const reused = createSnowTrackSurface(scene, 'next', 128, { size: 256, origin: { x: 0, y: 0 }, night: false })
    expect(reused.key).toBe(surface.key)
    expect(texture.setSize).toHaveBeenCalledWith(128, 128)
    reused.paint(segment)
    reused.flush()
    expect(texture.clear).toHaveBeenCalledTimes(2)
    expect(texture.stamp).toHaveBeenCalledTimes(5)
    expect(manager.addDynamicTexture).toHaveBeenCalledOnce()
    expect(manager.createCanvas).not.toHaveBeenCalled()
    expect(manager.remove).not.toHaveBeenCalled()
    reused.release()
  })
})

it('uses the same GPU brush and pooled framebuffer for carpet and sand', () => {
  const texture = { key: 'gpu', width: 256, height: 256, clear: vi.fn(), stamp: vi.fn(), render: vi.fn(), setSize: vi.fn() }
  const manager = { exists: vi.fn(() => true), addDynamicTexture: vi.fn(() => texture), createCanvas: vi.fn(), remove: vi.fn() }
  const scene = { game: { renderer: { type: 2 } }, textures: manager } as unknown as Phaser.Scene
  for (const material of ['carpet', 'sand'] as const) {
    const profile = TIRE_TRAIL_PROFILES[material]
    const surface = createSnowTrackSurface(scene, material, 256, { size: 256, origin: { x: 0, y: 0 }, night: false, profile })
    surface.paint(segment)
    surface.flush()
    expect(texture.stamp).toHaveBeenLastCalledWith('trackforge-snow-trail-brush-v1', '__BASE', 20, 20, expect.objectContaining({ tint: profile.center, alpha: .45 }))
    surface.release()
  }
  expect(manager.addDynamicTexture).toHaveBeenCalledOnce()
  expect(texture.clear).toHaveBeenCalledTimes(2)
  expect(manager.createCanvas).not.toHaveBeenCalled()
})


it('passes the selected material through the Canvas fallback rather than using snow colors', () => {
  const colors: string[] = []
  const context = {
    save: vi.fn(), restore: vi.fn(), setTransform: vi.fn(), beginPath: vi.fn(),
    moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), fillRect: vi.fn(),
    set strokeStyle(color: string) { colors.push(color) },
  }
  const texture = { context, refresh: vi.fn() }
  const manager = { createCanvas: vi.fn(() => texture), remove: vi.fn() }
  const scene = { game: { renderer: { type: 1 } }, textures: manager } as unknown as Phaser.Scene
  const surface = createSnowTrackSurface(scene, 'carpet', 128, { size: 256, origin: { x: 0, y: 0 }, night: false, profile: TIRE_TRAIL_PROFILES.carpet })
  surface.paint(segment)
  surface.flush()
  expect(colors).toEqual(['rgba(110,150,216,0.12)', 'rgba(24,60,132,0.45)'])
  expect(context.stroke).toHaveBeenCalledTimes(2)
  expect(texture.refresh).toHaveBeenCalledOnce()
  surface.release()
  expect(manager.remove).toHaveBeenCalledWith('carpet')
})
