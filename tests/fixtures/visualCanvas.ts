import { vi } from 'vitest'

export function mockCanvasContexts(contextForCanvas: (canvas: HTMLCanvasElement) => Partial<CanvasRenderingContext2D> | null) {
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
  vi.mocked(HTMLCanvasElement.prototype.getContext, { partial: true }).mockImplementation(function (this: HTMLCanvasElement) {
    return contextForCanvas(this)
  })
  return getContext
}
