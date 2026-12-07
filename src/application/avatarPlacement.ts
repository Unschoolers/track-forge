export type AvatarScreen = 'home' | 'start'

export interface AvatarPlacement {
  readonly x: number
  readonly y: number
  readonly scale: number
  readonly hidden: boolean
}

export type AvatarPlacements = Readonly<Record<AvatarScreen, AvatarPlacement>>

export const DEFAULT_AVATAR_PLACEMENT: AvatarPlacement = {
  x: .95, y: .78, scale: .7, hidden: false,
}

export const AVATAR_SCALE_MIN = .25
export const AVATAR_SCALE_MAX = 1

function bounded(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value)) : fallback
}

export function normalizeAvatarPlacement(value: unknown): AvatarPlacement {
  const input = value && typeof value === 'object' ? value as Partial<AvatarPlacement> : {}
  return {
    x: bounded(input.x, DEFAULT_AVATAR_PLACEMENT.x, 0, 1),
    y: bounded(input.y, DEFAULT_AVATAR_PLACEMENT.y, 0, 1),
    scale: bounded(input.scale, DEFAULT_AVATAR_PLACEMENT.scale, AVATAR_SCALE_MIN, AVATAR_SCALE_MAX),
    hidden: input.hidden === true,
  }
}

export function normalizeAvatarPlacements(value: unknown): AvatarPlacements {
  const input = value && typeof value === 'object' ? value as Partial<AvatarPlacements> : {}
  // Home is authoritative; retain the legacy pair on disk for rollback compatibility.
  const shared = normalizeAvatarPlacement(input.home ?? input.start)
  return { home: shared, start: shared }
}
