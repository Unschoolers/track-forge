import { decodeWeeklyCupConfiguration, type WeeklyCupConfiguration } from './weeklyCupConfiguration.js'

export const ADMIN_CUP_CALENDAR_WEEKS = 8
export type AdminCupAdmission = 'legacy' | 'automatic' | 'open' | 'locked' | 'closed'
export interface AdminCupCalendarSlot {
  readonly configuration: WeeklyCupConfiguration
  readonly admission: AdminCupAdmission
}
export interface AdminCupCalendar {
  readonly currentWeek: number
  readonly slots: readonly AdminCupCalendarSlot[]
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function decodeSlot(value: unknown): AdminCupCalendarSlot | undefined {
  if (!object(value)) return undefined
  const configuration = decodeWeeklyCupConfiguration(value.configuration)
  const admission = value.admission
  if (!configuration || (admission !== 'legacy' && admission !== 'automatic' && admission !== 'open' &&
      admission !== 'locked' && admission !== 'closed')) return undefined
  return { configuration, admission }
}
export function decodeAdminCupCalendar(value: unknown): AdminCupCalendar | undefined {
  if (!object(value) || typeof value.currentWeek !== 'number' || !Array.isArray(value.slots) ||
      value.slots.length !== ADMIN_CUP_CALENDAR_WEEKS) return undefined
  const currentWeek = value.currentWeek
  const slots: AdminCupCalendarSlot[] = []
  for (const [index, raw] of value.slots.entries()) {
    const slot = decodeSlot(raw)
    if (!slot || slot.configuration.snapshot.week !== currentWeek + index * 7) return undefined
    slots.push(slot)
  }
  return { currentWeek, slots }
}
