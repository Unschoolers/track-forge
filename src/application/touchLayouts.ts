export const MIN_TOUCH_SIZE = 60
export const MAX_TOUCH_SIZE = 160

export type TouchControl = 'steering' | 'left' | 'right' | 'brake' | 'throttle' | 'recover'

export type TouchPlacement = {
  readonly x: number
  readonly y: number
  readonly size: number
}

export type TouchLayout = Readonly<Partial<Record<TouchControl, TouchPlacement>>>
export type TouchLayoutKey = `${'portrait' | 'landscape'}-${'drag' | 'buttons'}-${'auto' | 'manual'}-${'left' | 'right'}`
export type TouchLayouts = Readonly<Partial<Record<TouchLayoutKey, TouchLayout>>>
