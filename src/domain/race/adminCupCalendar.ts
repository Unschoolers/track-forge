import { decodeRacerRef, type RacerRef } from '../contentStudio/racers.js'
import { decodeCupPublicationPolicy, type CupPublicationPolicy } from './cupPublicationPolicy.js'
import { decodeWeeklyCupConfiguration, type WeeklyCupConfiguration } from './weeklyCupConfiguration.js'

export const ADMIN_CUP_CALENDAR_WEEKS = 8
export const CUP_WEEK_DAYS = 7
const MAX_REASON_LENGTH = 120
const admissions = ['legacy', 'automatic', 'unpublished', 'open', 'locked', 'closed'] as const
export type AdminCupAdmission = (typeof admissions)[number]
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
  readonly racerEditUnavailableReason?: string
  readonly legendaryArtworkEditAvailable?: boolean
  readonly legendaryArtworkEditUnavailableReason?: string
  readonly verification?: { readonly pending: number; readonly closure: 'open' | 'finalizing' | 'frozen' }
}
export interface AdminCupCalendar {
  readonly currentWeek: number
  readonly slots: readonly AdminCupCalendarSlot[]
  readonly previousSlot?: AdminCupCalendarSlot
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
function decodeSlotActions(value: Record<string, unknown>) {
  if ([value.cancelAvailable, value.rescheduleAvailable, value.rewardEditAvailable, value.legendaryArtworkEditAvailable].some(flag => flag !== undefined && typeof flag !== 'boolean')) return undefined
  const racerEdit = decodeRacerEdit(value.racerEditAvailable, value.racerEditUnavailableReason)
  if (!racerEdit) return undefined
  const reason = value.legendaryArtworkEditUnavailableReason
  if (reason !== undefined && !validUnavailableReason(reason, value.legendaryArtworkEditAvailable)) return undefined
  return { ...(value.cancelAvailable === true ? { cancelAvailable: true } : {}),
    ...(value.rescheduleAvailable === true ? { rescheduleAvailable: true } : {}),
    ...(value.rewardEditAvailable === true ? { rewardEditAvailable: true } : {}),
    ...racerEdit,
    ...(value.legendaryArtworkEditAvailable === true ? { legendaryArtworkEditAvailable: true } : {}),
    ...(reason ? { legendaryArtworkEditUnavailableReason: reason } : {}) }
}

function validUnavailableReason(reason: unknown, available: unknown): reason is string {
  return typeof reason === 'string' && !!reason.trim() && reason.length <= MAX_REASON_LENGTH && available !== true
}

function decodeRacerEdit(available: unknown, reason: unknown) {
  if (available !== undefined && typeof available !== 'boolean') return undefined
  if (reason !== undefined && !validUnavailableReason(reason, available)) return undefined
  return { ...(available === true ? { racerEditAvailable: true } : {}),
    ...(reason ? { racerEditUnavailableReason: reason } : {}) }
}

function decodeSlot(value: unknown): AdminCupCalendarSlot | undefined {
  if (!object(value)) return undefined
  const configuration = decodeWeeklyCupConfiguration(value.configuration)
  const admission = admissions.find(candidate => candidate === value.admission)
  if (!configuration || !admission) return undefined
  const metadata = decodeSlotMetadata(value)
  if (metadata) return { configuration, admission, ...metadata }
}

function decodeSlotMetadata(value: Record<string, unknown>) {
  const season = decodeSeasonSummary(value.season)
  if (value.season !== undefined && !season) return undefined
  const actions = decodeSlotActions(value)
  if (!actions) return undefined
  const verification = decodeVerification(value.verification)
  if (value.verification !== undefined && !verification) return undefined
  let racerReward: RacerRef | undefined
  try { racerReward = value.racerReward === undefined ? undefined : decodeRacerRef(value.racerReward) } catch { return undefined }
  return { ...(season ? { season } : {}), ...(racerReward ? { racerReward } : {}), ...(verification ? { verification } : {}), ...actions }
}

function decodeCalendarSlots(currentWeek: number, values: readonly unknown[]) {
  const slots: AdminCupCalendarSlot[] = []
  for (const [index, raw] of values.entries()) {
    const slot = decodeSlot(raw)
    if (!slot || slot.configuration.snapshot.week !== currentWeek + index * CUP_WEEK_DAYS) return undefined
    slots.push(slot)
  }
  return slots
}

function decodeCalendarActions(value: Record<string, unknown>) {
  const releasePolicy = value.releasePolicy == null ? null : decodeCupPublicationPolicy(value.releasePolicy)
  const endEditPolicy = value.endEditPolicy == null ? null : decodeCupPublicationPolicy(value.endEditPolicy)
  const flags = [value.endEditAvailable, value.advanceAvailable]
  if (releasePolicy === undefined || endEditPolicy === undefined || flags.some(flag => flag !== undefined && typeof flag !== 'boolean')) return undefined
  return { ...(value.releasePolicy === undefined ? {} : { releasePolicy }),
    ...(value.advanceAvailable === true ? { advanceAvailable: true } : {}), ...(value.endEditAvailable === true ? { endEditAvailable: true } : {}),
    ...(value.endEditPolicy === undefined ? {} : { endEditPolicy }) }
}

export function decodeAdminCupCalendar(value: unknown): AdminCupCalendar | undefined {
  if (!object(value) || typeof value.currentWeek !== 'number' || !Array.isArray(value.slots) ||
      value.slots.length !== ADMIN_CUP_CALENDAR_WEEKS) return undefined
  const currentWeek = value.currentWeek
  const slots = decodeCalendarSlots(currentWeek, value.slots)
  const actions = decodeCalendarActions(value)
  if (!slots || !actions) return undefined
  const previousSlot = decodeSlot(value.previousSlot)
  if (value.previousSlot !== undefined && (previousSlot?.configuration.snapshot.week !== currentWeek - CUP_WEEK_DAYS || previousSlot.admission !== 'closed')) return undefined
  return { currentWeek, slots, ...(previousSlot ? { previousSlot } : {}), ...actions }
}
