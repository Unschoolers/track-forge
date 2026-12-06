import { describe, expect, it, vi } from 'vitest'
import { SnowNormalLighting, snowLightIndex } from '@/presentation/snowNormalLighting'
import { bakeGroundSun } from '@/phaser/rendering/groundSunBake'

vi.mock('@/phaser/rendering/groundSunBake', () => ({
  bakeGroundSun: vi.fn(() => ({} as HTMLCanvasElement)),
}))

const source = { naturalWidth: 512, naturalHeight: 512 } as HTMLImageElement

describe('snow normal lighting', () => {
  it('counter-rotates the light when a stamp rotates in world space', () => {
    const initial = snowLightIndex(0, 8)
    expect(snowLightIndex(Math.PI / 2, 8)).toBe((initial + 6) % 8)
    expect(snowLightIndex(-Math.PI / 2, 8)).toBe((initial + 2) % 8)
    expect(snowLightIndex(Math.PI * 2, 8)).toBe(initial)
  })

  it('prepares bounded shared directional variants and uses weaker road relief', () => {
    vi.mocked(bakeGroundSun).mockClear()
    const lighting = new SnowNormalLighting(source, source)
    const progress = Array.from(lighting.prepare())
    expect(progress).toHaveLength(12)
    expect(progress.at(-1)).toBe(1)
    expect(bakeGroundSun).toHaveBeenCalledTimes(12)
    const ground = lighting.image(0, 'ground')
    const road = lighting.image(0, 'road')
    expect(lighting.image(Math.PI * 2, 'ground')).toBe(ground)
    expect(lighting.image(0, 'prop')).toBe(ground)
    expect(road).not.toBe(ground)
    expect(bakeGroundSun).toHaveBeenCalledTimes(12)
    const groundConfig = vi.mocked(bakeGroundSun).mock.calls[0]?.[2]
    const roadConfig = vi.mocked(bakeGroundSun).mock.calls[8]?.[2]
    expect(groundConfig?.intensity).toBeGreaterThan(roadConfig?.intensity ?? 0)
    Array.from(lighting.prepare())
    expect(bakeGroundSun).toHaveBeenCalledTimes(12)
  })

  it('rejects a misaligned normal map', () => {
    const wrong = { naturalWidth: 256, naturalHeight: 512 } as HTMLImageElement
    expect(() => new SnowNormalLighting(source, wrong)).toThrow('dimensions must align')
  })
})
