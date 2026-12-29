import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { webpDimensions } from '@/domain/contentStudio/raster'

/** The loader receives the actual asset sizes. No browser decoding or graphics driver is needed. */
function artworkHost(damage?: string) {
  const requests: string[] = []
  class TestImage {
    naturalWidth = 0
    naturalHeight = 0
    onload?: () => void
    set src(url: string) {
      const path = new URL(url, 'https://example.test').pathname
      requests.push(path)
      if (path.endsWith('.webp')) {
        const [width, height] = webpDimensions(readFileSync(resolve(`.${path}`)))
        this.naturalWidth = damage && path.endsWith(damage) ? 1 : width
        this.naturalHeight = height
      }
      this.onload?.()
    }
  }
  const canvases: { width: number; height: number }[] = []
  const imageData = (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) })
  const read = vi.fn((_x: number, _y: number, width: number, height: number) => imageData(width, height))
  const noop = () => undefined
  const createElement = () => {
    const canvas = { width: 0, height: 0, getContext: (): unknown => context }
    const context = {
      canvas, save: noop, restore: noop, drawImage: noop, fillRect: noop, translate: noop, rotate: noop,
      stroke: noop, setLineDash: noop, createLinearGradient: () => ({ addColorStop: noop }),
      createImageData: imageData, getImageData: read, putImageData: noop,
    }
    canvases.push(canvas)
    return canvas
  }
  vi.stubGlobal('Image', TestImage)
  vi.stubGlobal('Path2D', class {})
  vi.stubGlobal('document', { createElement })
  return { requests, canvases, read }
}

describe('environment artwork readiness', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('loads sources once but creates only the selected lighting, resuming individual road strips on demand', async () => {
    const host = artworkHost()
    const art = await import('@/presentation/environments/meadowBitmapArt')
    expect(art.getEnvironmentBitmapArt('desert', true)).toBeUndefined()
    const loading = art.loadEnvironmentBitmapArt()
    expect(art.loadEnvironmentBitmapArt()).toBe(loading)
    await loading
    const sources = host.requests.length
    expect(host.canvases).toHaveLength(0)
    const job = art.prepareEnvironmentBitmapArt('desert', true, 'none')
    expect(job.next().done).toBe(false)
    expect(host.read).not.toHaveBeenCalled()
    expect(job.next().done).toBe(false)
    expect(host.read).toHaveBeenCalledOnce()
    job.return()

    const night = art.getEnvironmentBitmapArt('desert', true)
    expect(night?.daylight).toBeUndefined()
    expect(night?.road.street.height).toBe(768)
    expect(host.read).toHaveBeenCalledOnce()
    Array.from(art.prepareEnvironmentBitmapArt('desert', true, 'none'))
    expect(host.read).toHaveBeenCalledTimes(3)
    expect(host.canvases.filter(canvas => canvas.width === 1024)).toHaveLength(1)
    const count = host.canvases.length
    Array.from(art.prepareEnvironmentBitmapArt('desert', true, 'wet'))
    expect(art.getEnvironmentBitmapArt('desert', true)).toBe(night)
    expect(host.canvases).toHaveLength(count)

    const day = art.getEnvironmentBitmapArt('desert', false)
    expect(day?.water).toBe(night?.water)
    expect(day?.road.street).not.toBe(night?.road.street)
    expect(day?.daylight?.row).toBe(1)
    expect(host.read).toHaveBeenCalledTimes(3)
    expect(host.requests).toHaveLength(sources)
  })

  it('keeps direct editor and preview reads synchronous, including snow and district artwork', async () => {
    const host = artworkHost()
    const art = await import('@/presentation/environments/meadowBitmapArt')
    expect(Array.from(art.prepareEnvironmentBitmapArt('grass', false, 'snow'))).toEqual([])
    await art.loadEnvironmentBitmapArt()
    const sources = host.requests.length
    Array.from(art.prepareEnvironmentBitmapArt('grass', false, 'snow'))
    const count = host.canvases.length
    expect(art.getSnowGroundArt(false).width).toBe(1024)
    expect(art.getSnowDepositArt().naturalWidth).toBe(512)
    expect(art.getMeadowBitmapArt(false)?.tree.width).toBe(64)
    expect(host.canvases).toHaveLength(count)
    expect(art.getSnowGroundArt(true)).not.toBe(art.getSnowGroundArt(false))
    const city = art.getEnvironmentBitmapArt('cityscape', true)
    expect(city?.districtStrips?.().docks.height).toBe(768)
    expect(art.getEnvironmentBitmapArt('kids-room', true)?.road.ice.height).toBe(768)
    expect(host.requests).toHaveLength(sources)
  })

  it.each(['kids-room/roads.webp', 'daylight.webp', 'snow-ground.webp'])('rejects malformed %s before exposing artwork', async path => {
    artworkHost(path)
    const art = await import('@/presentation/environments/meadowBitmapArt')
    await expect(art.loadEnvironmentBitmapArt()).rejects.toThrow(/dimensions/)
    expect(art.getEnvironmentBitmapArt('grass', false)).toBeUndefined()
  })
})
