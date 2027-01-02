import { vi } from 'vitest'

export function createLineGraphics() {
  return { lineStyle: vi.fn(), lineBetween: vi.fn() }
}

export function createEffectGraphics() {
  return { ...createLineGraphics(), fillStyle: vi.fn(), fillCircle: vi.fn() }
}
