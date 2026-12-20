export interface CardFraming {
  readonly x: number
  readonly y: number
  readonly scale: number
}

export const DEFAULT_CARD_FRAMING: CardFraming = { x: 0, y: 0, scale: 1 }
const FRAMING_LIMITS = { minOffset: -0.5, maxOffset: 0.5, minScale: 0.5, maxScale: 1.75 } as const

function clamp(value: number, minimum: number, maximum: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(maximum, Math.max(minimum, value)) : fallback
}

/** Gesture values are clamped locally. Wire values must pass strict decoding. */
export function normalizeCardFraming(value: CardFraming): CardFraming {
  return {
    x: clamp(value.x, FRAMING_LIMITS.minOffset, FRAMING_LIMITS.maxOffset, DEFAULT_CARD_FRAMING.x),
    y: clamp(value.y, FRAMING_LIMITS.minOffset, FRAMING_LIMITS.maxOffset, DEFAULT_CARD_FRAMING.y),
    scale: clamp(value.scale, FRAMING_LIMITS.minScale, FRAMING_LIMITS.maxScale, DEFAULT_CARD_FRAMING.scale),
  }
}

export function sameFraming(a: CardFraming, b: CardFraming): boolean {
  return a.x === b.x && a.y === b.y && a.scale === b.scale
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function within(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum
}

export function decodeCardFraming(value: unknown): CardFraming | undefined {
  if (!record(value) || Object.keys(value).some(key => !['x', 'y', 'scale'].includes(key)) ||
    !within(value.x, FRAMING_LIMITS.minOffset, FRAMING_LIMITS.maxOffset) ||
    !within(value.y, FRAMING_LIMITS.minOffset, FRAMING_LIMITS.maxOffset) ||
    !within(value.scale, FRAMING_LIMITS.minScale, FRAMING_LIMITS.maxScale)) return undefined
  return { x: value.x, y: value.y, scale: value.scale }
}
