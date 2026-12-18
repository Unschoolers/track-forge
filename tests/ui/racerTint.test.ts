// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyRacerTint, racerSampleHue } from '@/ui/components/racerTint'

describe('racer artwork hue', () => {
	it.each([
		[[0, 0, 255, 255], 247],
		[[0, 255, 0, 255], 127],
		[[255, 255, 0, 255], 67],
		[[255, 0, 0, 255], 7],
	])('detects saturated artwork colors', (pixel, hue) => {
		expect(racerSampleHue(pixel)).toBe(hue)
	})

	it('ignores transparent, gray and skin pixels', () => {
		expect(
			racerSampleHue([0, 255, 0, 0, 120, 120, 120, 255, 200, 145, 100, 255]),
		).toBe(215)
		expect(racerSampleHue([200, 145, 100, 255, 0, 0, 255, 255])).toBe(247)
	})
})

describe('tint image loading', () => {
  afterEach(() => vi.restoreAllMocks())
  it('samples data artwork and caches the hue', () => {
    const drawImage = vi.fn()
    const getImageData = vi.fn(() => ({ data: [0, 255, 0, 255] }))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage, getImageData } as unknown as CanvasRenderingContext2D)
    const image = document.createElement('img')
    image.src = 'data:image/png;base64,AA=='
    Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 1 } })
    const first = document.createElement('div')
    const second = document.createElement('div')
    applyRacerTint(image, first)
    applyRacerTint(image, second)
    expect(first.style.getPropertyValue('--racer-hue')).toBe('127')
    expect(second.style.getPropertyValue('--racer-hue')).toBe('127')
    expect(drawImage).toHaveBeenCalledTimes(1)
  })

  it('loads remote artwork anonymously once for concurrent tiles and caches it', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(), getImageData: () => ({ data: [0, 255, 0, 255] }) } as unknown as CanvasRenderingContext2D)
    const source = document.createElement('img')
    source.src = 'https://art.example/trackforge/racer-art/r/1/common'
    Object.defineProperties(source, { complete: { value: true }, naturalWidth: { value: 1 } })
    const original = document.createElement.bind(document)
    let sampler: HTMLImageElement | undefined
    const create = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const element = original(tag)
      if (tag === 'img') sampler = element as HTMLImageElement
      return element
    }) as typeof document.createElement)
    const first = original('div')
    const second = original('div')
    applyRacerTint(source, first)
    applyRacerTint(source, second)
    expect(create.mock.calls.filter(([tag]) => tag === 'img')).toHaveLength(1)
    expect(sampler?.crossOrigin).toBe('anonymous')
    sampler?.dispatchEvent(new Event('load'))
    await vi.waitFor(() => expect(first.style.getPropertyValue('--racer-hue')).toBe('127'))
    expect(second.style.getPropertyValue('--racer-hue')).toBe('127')
    const third = original('div')
    applyRacerTint(source, third)
    expect(third.style.getPropertyValue('--racer-hue')).toBe('127')
    expect(create.mock.calls.filter(([tag]) => tag === 'img')).toHaveLength(1)
  })

  it('leaves the default tint when canvas access fails', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(), getImageData: () => { throw new DOMException('Tainted canvas', 'SecurityError') } } as unknown as CanvasRenderingContext2D)
    const image = document.createElement('img')
    image.src = 'data:image/png;base64,AQ=='
    Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 1 } })
    const tile = document.createElement('div')
    expect(() => applyRacerTint(image, tile)).not.toThrow()
    expect(tile.style.getPropertyValue('--racer-hue')).toBe('')
  })
})
