/** Compact, validated multiplayer cosmetic. Never sent in high-frequency pose packets. */
export const TOPPER_ICONS = {
  star: 'Star',
  flag: 'Finish Line',
  bolt: 'Voltage',
  crown: 'Champion',
  diamond: 'Diamond',
  ball: 'Ball',
  turbo: 'Turbo',
  flame: 'Inferno',
  helmet: 'Racer',
  wingedTire: 'Burnout',
  overdrive: 'Overdrive',
} as const

export const TOPPER_COLORS = {
  cyan: 0x45deff,
  pink: 0xff679f,
  orange: 0xff9a46,
  lime: 0x9df45b,
  violet: 0xb89aff,
  gold: 0xffdb55,
} as const

export type TopperIcon = keyof typeof TOPPER_ICONS
export type TopperColor = keyof typeof TOPPER_COLORS
