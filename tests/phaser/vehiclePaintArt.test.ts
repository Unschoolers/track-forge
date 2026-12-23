// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { canApplyVehicleFinish, createPaintedVehicleBitmap, createShopVehicleBitmap, registerPaintSource } from '@/presentation/vehiclePaintArt'
import { drawMetallicReflection, finishStyle } from '@/presentation/metallicVehicleFinish'

vi.mock(import('@/presentation/metallicVehicleFinish'), async importOriginal => ({
  ...await importOriginal(),
  drawMetallicReflection: vi.fn(),
}))

type Bitmap = HTMLImageElement | HTMLCanvasElement

function paintCanvas() {
  const pixels = new Map<Bitmap, Uint8ClampedArray>()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return {
      canvas: this,
      drawImage: (image: Bitmap) => {
        const source = pixels.get(image)
        if (source) pixels.set(this, source.slice())
      },
      getImageData: () => ({ data: pixels.get(this)?.slice() }),
      createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: ({ data }: ImageData) => pixels.set(this, data.slice()),
      globalCompositeOperation: 'source-over',
    } as unknown as CanvasRenderingContext2D
  })
  const bitmap = (data: number[]) => {
    const image = { naturalWidth: data.length / 4, naturalHeight: 1 } as HTMLImageElement
    pixels.set(image, Uint8ClampedArray.from(data))
    return image
  }
  return { bitmap, rgba: (image: Bitmap | undefined) => image && [...(pixels.get(image) ?? [])] }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.mocked(drawMetallicReflection).mockClear()
})

describe('explicit shop finish artwork', () => {
  it('masks factory stock panels without repainting or including trim', () => {
    const { bitmap, rgba } = paintCanvas()
    const factory = [20, 110, 200, 129, 90, 90, 90, 255, 255, 30, 30, 255, 20, 110, 200, 0]
    const onMetallicMask = vi.fn<(mask: HTMLCanvasElement) => void>()

    const canvas = createPaintedVehicleBitmap(bitmap(factory), { car: 'blue', paint: 'factory', finish: 'metallic' }, { onMetallicMask })

    expect(rgba(canvas)).toEqual(factory)
    expect(rgba(onMetallicMask.mock.calls[0]?.[0])).toEqual([0, 0, 0, 129, ...Array(12).fill(0)])
  })

  it('keeps blue-tinted glass dark and blends the boundary of a stock panel before recoloring', () => {
    const { bitmap, rgba } = paintCanvas()
    const samples = [21, 38, 55, 255, 25, 70, 115, 255, 10, 90, 220, 255]
    for (const paint of ['factory', 'silver'] as const) {
      const onMetallicMask = vi.fn<(mask: HTMLCanvasElement) => void>()
      createPaintedVehicleBitmap(bitmap(samples), { car: 'blue', paint, finish: 'metallic' }, { onMetallicMask })
      const mask = rgba(onMetallicMask.mock.calls[0]?.[0])
      expect(mask?.[3]).toBe(0)
      expect(mask?.[7]).toBeGreaterThan(0)
      expect(mask?.[7]).toBeLessThan(255)
      expect(mask?.[11]).toBe(255)
    }
  })

  it('recolors authored stock panels without changing glass, trim or alpha', () => {
    const { bitmap, rgba } = paintCanvas()
    const factory = bitmap([220, 180, 20, 220, 20, 45, 60, 255, 100, 100, 100, 255])
    const source = bitmap([200, 10, 200, 220, 20, 45, 60, 255, 100, 100, 100, 255])
    const mask = bitmap([0, 0, 0, 220, 0, 0, 0, 0, 0, 0, 0, 0])
    registerPaintSource(factory, source, mask)
    const onMetallicMask = vi.fn()

    const painted = createPaintedVehicleBitmap(factory, { car: 'yellow', paint: 'blue', finish: 'metallic' }, { onMetallicMask })
    const pixels = rgba(painted)
    expect(pixels?.slice(0, 4)).not.toEqual([200, 10, 200, 220])
    expect(pixels?.slice(3)).toEqual([220, 20, 45, 60, 255, 100, 100, 100, 255])
    // The reflection is clipped by both silhouette alpha and authored mask coverage.
    expect(rgba(onMetallicMask.mock.calls[0]?.[0])).toEqual([0, 0, 0, Math.round(220 * 220 / 255), ...Array(8).fill(0)])
  })

  it('bakes a masked reflection onto the authored factory image in the Garage', () => {
    const { bitmap, rgba } = paintCanvas()
    const factory = [120, 200, 80, 120, 150, 160, 180, 255]
    const image = bitmap(factory)
    const source = bitmap([180, 20, 180, 120, 150, 160, 180, 255])
    const mask = bitmap([0, 0, 0, 255, 0, 0, 0, 0])
    registerPaintSource(image, source, mask)
    expect(canApplyVehicleFinish(image)).toBe(true)

    const canvas = createShopVehicleBitmap(image, { car: 'green', paint: 'factory', finish: 'metallic' })

    expect(rgba(canvas)).toEqual(factory)
    expect(rgba(vi.mocked(drawMetallicReflection).mock.calls[0]?.[1])).toEqual([0, 0, 0, 120, 0, 0, 0, 0])
  })

  it.each(['metallic', 'chrome', 'pearlescent'] as const)('keeps fixed artwork unchanged under %s', finish => {
    const { bitmap, rgba } = paintCanvas()
    const factory = [20, 180, 30, 255]
    const image = bitmap(factory)
    expect(canApplyVehicleFinish(image)).toBe(true)
    registerPaintSource(image, image, undefined)
    expect(canApplyVehicleFinish(image)).toBe(false)
    const onMetallicMask = vi.fn()

    const canvas = createPaintedVehicleBitmap(image, { car: 'green', paint: 'factory', finish }, { onMetallicMask })

    expect(rgba(canvas)).toEqual(factory)
    expect(onMetallicMask).not.toHaveBeenCalled()
    expect(drawMetallicReflection).not.toHaveBeenCalled()
  })

  it.each(['chrome', 'pearlescent'] as const)('uses the %s style and feathers an authored reflection mask', finish => {
    const { bitmap, rgba } = paintCanvas()
    const source = bitmap([20, 120, 210, 216, 90, 90, 90, 255, 55, 58, 62, 255])
    const bodyMask = bitmap([0, 0, 0, 128, 0, 0, 0, 0, 0, 0, 0, 0])
    registerPaintSource(source, source, bodyMask)

    createShopVehicleBitmap(source, { car: 'blue', paint: 'silver', finish })
    const call = vi.mocked(drawMetallicReflection).mock.calls[0]
    expect(call?.[4]).toBe(finishStyle(finish))
    expect(rgba(call?.[1])).toEqual([0, 0, 0, 108, 0, 0, 0, 0, 0, 0, 0, 0])
  })

  it.each([
    ['blue', 'silver', [20, 110, 200, 255]],
    ['yellow', 'blue', [220, 180, 20, 255]],
  ] as const)('renders %s Super Rare %s paint matte unless explicitly given a finish', (car, paint, samples) => {
    const { bitmap, rgba } = paintCanvas()
    const image = bitmap([...samples])
    const onMetallicMask = vi.fn()
    const matte = createPaintedVehicleBitmap(image, { car, paint, finish: 'matte' }, { onMetallicMask })
    const trial = createShopVehicleBitmap(image, { car, paint, finish: 'matte', neon: 'gold' })

    expect(rgba(matte)).not.toEqual(rgba(image))
    expect(rgba(trial)).toEqual(rgba(matte))
    expect(onMetallicMask).not.toHaveBeenCalled()
    expect(drawMetallicReflection).not.toHaveBeenCalled()

    createPaintedVehicleBitmap(image, { car, paint, finish: 'metallic' })
    expect(drawMetallicReflection).toHaveBeenCalledOnce()
    expect(vi.mocked(drawMetallicReflection).mock.calls[0]?.[4]).toBe(finishStyle('metallic'))
  })
})
