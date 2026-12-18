import { TOPPER_ICONS, TOPPER_COLORS, type TopperIcon, type TopperColor } from '../../domain/playerTopper.js'
export { TOPPER_ICONS, TOPPER_COLORS, type TopperIcon, type TopperColor } from '../../domain/playerTopper.js'

export interface PlayerIdentity {
  readonly icon: TopperIcon
  readonly color: TopperColor
}

export const DEFAULT_PLAYER_IDENTITY: PlayerIdentity = { icon: 'star', color: 'cyan' }

/** Keep the original six-icon distribution for deterministic first-install selection. */
const RANDOM_STARTER_ICONS: readonly TopperIcon[] = ['star', 'flag', 'bolt', 'crown', 'diamond', 'ball']

/** Assign independent cosmetic attributes once for a new installation. */
export function randomPlayerIdentity(random: () => number = Math.random): PlayerIdentity {
  const icons = RANDOM_STARTER_ICONS
  const colors = Object.keys(TOPPER_COLORS) as TopperColor[]
  return {
    icon: icons[Math.floor(random() * icons.length)] ?? DEFAULT_PLAYER_IDENTITY.icon,
    color: colors[Math.floor(random() * colors.length)] ?? DEFAULT_PLAYER_IDENTITY.color,
  }
}

export function normalizePlayerIdentity(value: unknown): PlayerIdentity {
  if (typeof value !== 'object' || value === null) return { ...DEFAULT_PLAYER_IDENTITY }
  const candidate = value as Record<string, unknown>
  const icon = candidate.icon
  const color = candidate.color
  return {
    icon: typeof icon === 'string' && Object.hasOwn(TOPPER_ICONS, icon)
      ? icon as TopperIcon : DEFAULT_PLAYER_IDENTITY.icon,
    color: typeof color === 'string' && Object.hasOwn(TOPPER_COLORS, color)
      ? color as TopperColor : DEFAULT_PLAYER_IDENTITY.color,
  }
}

export function isPlayerIdentity(value: unknown): value is PlayerIdentity {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return typeof candidate.icon === 'string' && Object.hasOwn(TOPPER_ICONS, candidate.icon) &&
    typeof candidate.color === 'string' && Object.hasOwn(TOPPER_COLORS, candidate.color)
}
