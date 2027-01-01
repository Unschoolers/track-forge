import { vi } from 'vitest'

export function mockCanvasContexts(contextForCanvas: (canvas: HTMLCanvasElement) => Partial<CanvasRenderingContext2D> | null) {
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
  vi.mocked(HTMLCanvasElement.prototype.getContext, { partial: true }).mockImplementation(function (this: HTMLCanvasElement) {
    return contextForCanvas(this)
  })
  return getContext
}

export function createCanvasImageData(source: ImageData | number, height?: number, settings?: ImageDataSettings): ImageData {
  if (typeof source !== 'number') return new ImageData(source.width, source.height)
  if (height === undefined) throw new TypeError('Canvas image height is required')
  return new ImageData(source, height, settings)
}
