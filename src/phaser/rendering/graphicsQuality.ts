import type { GraphicsQuality } from '@/application/ports/storage'

function nativePixelRatio(devicePixelRatio: number): number {
  return Number.isFinite(devicePixelRatio) ? Math.max(1, devicePixelRatio) : 1
}

/** Render density is independent of world-space zoom and CSS input pixels. */
export function graphicsPixelRatio(quality: GraphicsQuality | undefined, devicePixelRatio: number): number {
  const native = nativePixelRatio(devicePixelRatio)
  if (quality === 'low') return 1
  if (quality === 'high') return native
  return Math.min(2, native)
}

/** Keep editor fill cost bounded while retaining distinct quality tiers on high-DPI phones. */
export function editorGraphicsPixelRatio(quality: GraphicsQuality | undefined, devicePixelRatio: number): number {
  const native = nativePixelRatio(devicePixelRatio)
  if (quality === 'low') return 1
  if (quality === 'high') return Math.min(2, native)
  return Math.min(1.5, native)
}

export function backingSize(width: number, height: number, ratio: number): { width: number; height: number } {
  return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) }
}
