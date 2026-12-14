import { decodeCalendarAdjustments, type CupCalendarAdjustment } from './cupCalendarAdjustment.js'
import { isWeeklyCupId, WEEKLY_CUP_START } from './cupLeaderboard.js'
import type { EarlyCupAdvance, CupScheduleSlot } from './cupEarlyAdvance.js'

const DAY = 86_400_000
const MAX_WRITERS = 32
const tokenPattern = /^[a-f0-9]{32}$/
const revisionPattern = /^[a-f0-9]{64}$/
export type CupWritePurpose = 'score' | 'schedule'
export interface CupWriter {
  readonly token: string
  readonly week: number
  readonly purpose: CupWritePurpose
  /** Missing metadata identifies a legacy, unreclaimable reservation. */
  readonly reservedAt?: number
  readonly writing?: true
}
export interface CupLifecycle {
  readonly week: number
  readonly writers: readonly CupWriter[]
  readonly advanceToken: string | null
  /** Calendar authority, stored only on the fixed inaugural-week lifecycle row. */
  readonly calendarAdjustments?: readonly CupCalendarAdjustment[]
  readonly committed: { readonly token: string; readonly plan: EarlyCupAdvance; readonly frozenTimes?: readonly number[] } | null
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function validToken(value: unknown): value is string {
  return typeof value === 'string' && tokenPattern.test(value)
}
function decodeSlot(value: unknown): CupScheduleSlot | undefined {
  if (!object(value) || !isWeeklyCupId(value.week) || typeof value.revision !== 'string' ||
      !revisionPattern.test(value.revision) || typeof value.startsAt !== 'number' || typeof value.endsAt !== 'number' ||
      !Number.isSafeInteger(value.startsAt) || !Number.isSafeInteger(value.endsAt) || value.startsAt >= value.endsAt) return
  return { week: value.week, revision: value.revision, startsAt: value.startsAt, endsAt: value.endsAt }
}
export function decodeEarlyAdvance(value: unknown, week: number): EarlyCupAdvance | undefined {
  if (!object(value) || value.schemaVersion !== 1) return
  const previous = decodeSlot(value.previous), next = decodeSlot(value.next)
  if (!previous || !next || previous.week !== week || next.week !== week + 7 ||
      previous.startsAt !== week * DAY || previous.endsAt !== next.startsAt ||
      next.startsAt >= (week + 7) * DAY || next.endsAt !== (week + 14) * DAY) return
  return { schemaVersion: 1, previous, next }
}
function decodeWriter(value: unknown, week: number): CupWriter | undefined {
  if (!object(value) || !validToken(value.token) || (value.week !== week && value.week !== week + 7) ||
      (value.purpose !== 'score' && value.purpose !== 'schedule')) return
  if (value.reservedAt !== undefined && (typeof value.reservedAt !== 'number' ||
      !Number.isSafeInteger(value.reservedAt) || value.reservedAt <= 0)) return
  if (value.writing !== undefined && (value.writing !== true || value.reservedAt === undefined)) return
  return { token: value.token, week: value.week, purpose: value.purpose,
    ...(value.reservedAt === undefined ? {} : { reservedAt: value.reservedAt }),
    ...(value.writing === true ? { writing: true } : {}) }
}
export const MAX_FROZEN_CUP_TIMES = 50_000

export function validFrozenCupTimes(value: unknown): value is readonly number[] {
  return Array.isArray(value) && value.length <= MAX_FROZEN_CUP_TIMES && value.every((time, index) =>
    Number.isSafeInteger(time) && time > 0 && time <= 14_400_000 && (index === 0 || time >= value[index - 1]))
}

function decodeCommit(value: unknown, week: number): CupLifecycle['committed'] | undefined {
  if (value === null) return null
  if (!object(value) || !validToken(value.token)) return
  const plan = decodeEarlyAdvance(value.plan, week)
  if (!plan || (value.frozenTimes !== undefined && !validFrozenCupTimes(value.frozenTimes))) return undefined
  return { token: value.token, plan, ...(value.frozenTimes === undefined ? {} : { frozenTimes: value.frozenTimes }) }
}
export function newCupLifecycle(week: number): CupLifecycle {
  if (!isWeeklyCupId(week)) throw new Error('Invalid Cup lifecycle week.')
  return { week, writers: [], advanceToken: null, committed: null }
}
function decodeWriters(values: readonly unknown[], week: number): CupWriter[] | undefined {
  const writers: CupWriter[] = []
  for (const raw of values) {
    const writer = decodeWriter(raw, week)
    if (!writer || writers.some(existing => existing.token === writer.token)) return
    writers.push(writer)
  }
  return writers
}

export function decodeCupLifecycle(value: unknown): CupLifecycle | undefined {
  if (!object(value) || !isWeeklyCupId(value.week) || !Array.isArray(value.writers) ||
      value.writers.length > MAX_WRITERS || (value.advanceToken !== null && !validToken(value.advanceToken))) return
  const week = value.week
  const writers = decodeWriters(value.writers, week)
  if (!writers) return
  const committed = decodeCommit(value.committed, week)
  if (committed === undefined || (value.advanceToken !== null && (writers.length > 0 || committed))) return
  if (committed && writers.some(writer => writer.week !== committed.plan.next.week || writer.purpose !== 'score' || writer.token === committed.token)) return
  const calendarAdjustments = value.calendarAdjustments === undefined ? undefined : decodeCalendarAdjustments(value.calendarAdjustments)
  if (value.calendarAdjustments !== undefined && (week !== WEEKLY_CUP_START || !calendarAdjustments)) return
  return { week, writers, advanceToken: value.advanceToken, committed,
    ...(calendarAdjustments === undefined ? {} : { calendarAdjustments }) }
}
/** Only reservations that have never crossed the durable mutation boundary can
 * be reclaimed. A paused caller must CAS its token into writing before I/O. */
export const CUP_PREWRITE_TIMEOUT_MS = 120_000

export function reapUnstartedCupWriters(state: CupLifecycle, now: number): CupLifecycle {
  const writers = state.writers.filter(writer => writer.reservedAt === undefined || writer.writing ||
    now - writer.reservedAt < CUP_PREWRITE_TIMEOUT_MS)
  return writers.length === state.writers.length ? state : { ...state, writers }
}

export function beginCupWriter(state: CupLifecycle, token: string): CupLifecycle | undefined {
  const writer = state.writers.find(item => item.token === token)
  if (!writer) return
  if (writer.writing || writer.reservedAt === undefined) return state
  return { ...state, writers: state.writers.map(item => item.token === token ? { ...item, writing: true } : item) }
}

/** A started remote mutation cannot expire, including across retries. */
export function reserveCupWriter(state: CupLifecycle, writer: CupWriter): CupLifecycle | undefined {
  if (!decodeWriter(writer, state.week) || state.advanceToken !== null) return
  const existing = state.writers.find(value => value.token === writer.token)
  if (existing) return existing.week === writer.week && existing.purpose === writer.purpose ? state : undefined
  if (state.committed && (writer.week !== state.committed.plan.next.week || writer.purpose !== 'score' ||
      writer.token === state.committed.token)) return
  if (state.writers.length >= MAX_WRITERS) return
  return { ...state, writers: [...state.writers, writer] }
}
export function releaseCupWriter(state: CupLifecycle, token: string): CupLifecycle {
  const writers = state.writers.filter(writer => writer.token !== token)
  return writers.length === state.writers.length ? state : { ...state, writers }
}
export function reserveCupAdvance(state: CupLifecycle, token: string): CupLifecycle | undefined {
  if (!validToken(token) || state.writers.length || state.committed) return
  if (state.advanceToken !== null) return state.advanceToken === token ? state : undefined
  return { ...state, advanceToken: token }
}
export function abortCupAdvance(state: CupLifecycle, token: string): CupLifecycle | undefined {
  if (state.committed || state.advanceToken !== token) return
  return { ...state, advanceToken: null }
}
export function commitCupAdvance(state: CupLifecycle, token: string, plan: EarlyCupAdvance, frozenTimes?: readonly number[]): CupLifecycle | undefined {
  if (state.committed) return state.committed.token === token ? state : undefined
  if (state.advanceToken !== token || state.writers.length || !decodeEarlyAdvance(plan, state.week)) return
  if (frozenTimes !== undefined && !validFrozenCupTimes(frozenTimes)) return
  return { ...state, advanceToken: null, committed: { token, plan, ...(frozenTimes === undefined ? {} : { frozenTimes }) } }
}
