import { decodeRacerRef, type RacerRef } from '../contentStudio/racers.js'
import { decodeCupPublicationPolicy, type CupPublicationPolicy } from './cupPublicationPolicy.js'
import { decodeWeeklyCupConfiguration, type WeeklyCupConfiguration } from './weeklyCupConfiguration.js'

export const ADMIN_CUP_CALENDAR_WEEKS = 8
export type AdminCupAdmission = 'legacy' | 'automatic' | 'unpublished' | 'open' | 'locked' | 'closed'
export interface AdminCupSeasonSummary {
  readonly title: string
  readonly week: number
  readonly total: number
}
export interface AdminCupCalendarSlot {
  readonly season?: AdminCupSeasonSummary
  readonly racerReward?: RacerRef
  readonly configuration: WeeklyCupConfiguration
  readonly admission: AdminCupAdmission
  readonly cancelAvailable?: boolean
  readonly rescheduleAvailable?: boolean
  readonly rewardEditAvailable?: boolean
  readonly racerEditAvailable?: boolean
  readonly verification?: { readonly pending: number; readonly closure: 'open' | 'finalizing' | 'frozen' }
}
export interface AdminCupCalendar {
  readonly currentWeek: number
  readonly slots: readonly AdminCupCalendarSlot[]
  readonly releasePolicy?: CupPublicationPolicy | null
  readonly advanceAvailable?: boolean
  readonly endEditAvailable?: boolean
  readonly endEditPolicy?: CupPublicationPolicy | null
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function decodeSeasonSummary(value: unknown): AdminCupSeasonSummary | undefined {
  if (!object(value) || typeof value.title !== 'string' || !value.title.trim() || value.title.length > 80 ||
    typeof value.week !== 'number' || !Number.isSafeInteger(value.week) || value.week < 1 ||
    typeof value.total !== 'number' || !Number.isSafeInteger(value.total) || value.total < value.week) return undefined
  return { title: value.title, week: value.week, total: value.total }
}
function decodeVerification(value: unknown): AdminCupCalendarSlot['verification'] {
  if (!object(value) || typeof value.pending !== 'number' || !Number.isSafeInteger(value.pending) || value.pending < 0 ||
      (value.closure !== 'open' && value.closure !== 'finalizing' && value.closure !== 'frozen')) return
  return { pending: value.pending, closure: value.closure }
}
function decodeSlotActions(value: Record<string, unknown>): Pick<AdminCupCalendarSlot, 'cancelAvailable' | 'rescheduleAvailable' | 'rewardEditAvailable' | 'racerEditAvailable'> | undefined {
  if ([value.cancelAvailable, value.rescheduleAvailable, value.rewardEditAvailable, value.racerEditAvailable].some(flag => flag !== undefined && typeof flag !== 'boolean')) return undefined
  return { ...(value.cancelAvailable === true ? { cancelAvailable: true } : {}),
    ...(value.rescheduleAvailable === true ? { rescheduleAvailable: true } : {}),
    ...(value.rewardEditAvailable === true ? { rewardEditAvailable: true } : {}),
    ...(value.racerEditAvailable === true ? { racerEditAvailable: true } : {}) }
}

function decodeSlot(value: unknown): AdminCupCalendarSlot | undefined {
  if (!object(value)) return undefined
  const configuration = decodeWeeklyCupConfiguration(value.configuration)
  const admission = value.admission
  if (!configuration || (admission !== 'legacy' && admission !== 'automatic' && admission !== 'unpublished' && admission !== 'open' &&
      admission !== 'locked' && admission !== 'closed')) return undefined
  const season = decodeSeasonSummary(value.season)
  if (value.season !== undefined && !season) return undefined
  const actions = decodeSlotActions(value)
  if (!actions) return undefined
  const verification = decodeVerification(value.verification)
  if (value.verification !== undefined && !verification) return undefined
  let racerReward: RacerRef | undefined
  try { racerReward = value.racerReward === undefined ? undefined : decodeRacerRef(value.racerReward) } catch { return undefined }
  return { configuration, admission, ...(season ? { season } : {}), ...(racerReward ? { racerReward } : {}), ...(verification ? { verification } : {}), ...actions }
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
  const releasePolicy = value.releasePolicy == null ? null : decodeCupPublicationPolicy(value.releasePolicy)
  const endEditPolicy = value.endEditPolicy == null ? null : decodeCupPublicationPolicy(value.endEditPolicy)
  if (releasePolicy === undefined || endEditPolicy === undefined ||
      (value.endEditAvailable !== undefined && typeof value.endEditAvailable !== 'boolean') ||
      (value.advanceAvailable !== undefined && typeof value.advanceAvailable !== 'boolean')) return undefined
  return { currentWeek, slots, ...(value.releasePolicy === undefined ? {} : { releasePolicy }),
    ...(value.advanceAvailable === true ? { advanceAvailable: true } : {}), ...(value.endEditAvailable === true ? { endEditAvailable: true } : {}),
    ...(value.endEditPolicy === undefined ? {} : { endEditPolicy }) }
}
