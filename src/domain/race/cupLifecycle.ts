import { validCupElapsedMs } from './cupTiming.js'
import { decodeCalendarAdjustments, type CupCalendarAdjustment } from './cupCalendarAdjustment.js'
import { isWeeklyCupId, WEEKLY_CUP_START } from './cupLeaderboard.js'
import type { EarlyCupAdvance, CupScheduleSlot } from './cupEarlyAdvance.js'
import { decodeCupClosingIdentity, decodeCupProofReservation, sameCupClosingIdentity, sameCupProofReservation, type CupClosingIdentity, type CupProofReservation } from './cupProofReservation.js'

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
  readonly proof?: CupProofReservation
}
export interface CupFinalization extends CupClosingIdentity {
  readonly frozenTimes?: readonly number[]
}
export interface CupLifecycle {
  readonly week: number
  readonly writers: readonly CupWriter[]
  readonly advanceToken: string | null
  readonly finalization?: CupFinalization
  /** Calendar authority, stored only on the fixed inaugural-week lifecycle row. */
  readonly calendarAdjustments?: readonly CupCalendarAdjustment[]
  readonly committed: { readonly token: string; readonly plan: EarlyCupAdvance; readonly verifiedPending?: true; readonly frozenTimes?: readonly number[] } | null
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
/** The dedicated admin wire contract carries effective, not nominal, dates.
 * Keep the historical lifecycle decoder above unchanged. */
export function decodeAdminEarlyAdvance(value: unknown, week: number): (EarlyCupAdvance & { calendarShifted?: true }) | undefined {
  if (!object(value) || value.calendarShifted !== true) return decodeEarlyAdvance(value, week)
  if (value.schemaVersion !== 1) return
  const previous = decodeSlot(value.previous), next = decodeSlot(value.next)
  if (!previous || !next || previous.week !== week || next.week !== week + 7 ||
      previous.startsAt <= 0 || previous.startsAt > week * DAY ||
      previous.endsAt !== next.startsAt || next.endsAt - next.startsAt !== 7 * DAY ||
      next.endsAt > (week + 14) * DAY || previous.endsAt - previous.startsAt > 7 * DAY) return
  return { schemaVersion: 1, previous, next, calendarShifted: true }
}

function validProofWriter(value: Record<string, unknown>, week: number, proof: CupProofReservation | undefined): boolean {
  return !!proof && value.week === week && value.purpose === 'score' &&
    value.writing === true && value.reservedAt === proof.receivedAt
}
function decodeWriter(value: unknown, week: number): CupWriter | undefined {
  if (!object(value) || !validToken(value.token) || (value.week !== week && value.week !== week + 7) ||
      (value.purpose !== 'score' && value.purpose !== 'schedule')) return
  if (value.reservedAt !== undefined && (typeof value.reservedAt !== 'number' ||
      !Number.isSafeInteger(value.reservedAt) || value.reservedAt <= 0)) return
  if (value.writing !== undefined && (value.writing !== true || value.reservedAt === undefined)) return
  const proof = decodeCupProofReservation(value.proof)
  if (value.proof !== undefined && !validProofWriter(value, week, proof)) return
  return { token: value.token, week: value.week, purpose: value.purpose,
    ...(value.reservedAt === undefined ? {} : { reservedAt: value.reservedAt }),
    ...(value.writing === true ? { writing: true } : {}), ...(proof ? { proof } : {}) }
}
export const MAX_FROZEN_CUP_TIMES = 50_000

export function validFrozenCupTimes(value: unknown): value is readonly number[] {
  return Array.isArray(value) && value.length <= MAX_FROZEN_CUP_TIMES && value.every((time, index) =>
    validCupElapsedMs(time) && (index === 0 || time >= value[index - 1]))
}

function decodeCommit(value: unknown, week: number): CupLifecycle['committed'] | undefined {
  if (value === null) return null
  if (!object(value) || !validToken(value.token)) return
  const plan = decodeEarlyAdvance(value.plan, week)
  if (!plan || (value.frozenTimes !== undefined && !validFrozenCupTimes(value.frozenTimes))) return undefined
  if (value.verifiedPending !== undefined && (value.verifiedPending !== true || value.frozenTimes !== undefined)) return
  return { token: value.token, plan, ...(value.verifiedPending ? { verifiedPending: true as const } : {}),
    ...(value.frozenTimes === undefined ? {} : { frozenTimes: value.frozenTimes }) }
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

function decodeFinalization(value: unknown, week: number): CupFinalization | undefined {
  const identity = decodeCupClosingIdentity(value)
  if (!identity || identity.week !== week || !object(value)) return
  if (value.frozenTimes === undefined) return identity
  return validFrozenCupTimes(value.frozenTimes) ? { ...identity, frozenTimes: value.frozenTimes } : undefined
}

function validFinalization(state: CupLifecycle): boolean {
  const finalization = state.finalization
  if (!finalization) return true
  if (state.committed || state.advanceToken !== null) return false
  const ownWriters = state.writers.filter(writer => writer.week === state.week)
  if (finalization.frozenTimes !== undefined && ownWriters.length) return false
  return ownWriters.every(writer => !writer.proof || writer.proof.revision === finalization.revision &&
    writer.proof.receivedAt < finalization.endsAt)
}

function validCommittedWriter(committed: NonNullable<CupLifecycle['committed']>, writer: CupWriter): boolean {
  if (writer.token === committed.token) return false
  if (writer.week === committed.plan.next.week) return writer.purpose === 'score'
  return committed.verifiedPending === true && writer.week === committed.plan.previous.week &&
    writer.proof?.revision === committed.plan.previous.revision && writer.proof.receivedAt < committed.plan.previous.endsAt
}

function validLegacyClosure(state: CupLifecycle): boolean {
  const { committed, advanceToken, writers } = state
  if (advanceToken !== null && (writers.length > 0 || committed)) return false
  return !committed || writers.every(writer => validCommittedWriter(committed, writer))
}

export function decodeCupLifecycle(value: unknown): CupLifecycle | undefined {
  if (!object(value) || !isWeeklyCupId(value.week) || !Array.isArray(value.writers) ||
      value.writers.length > MAX_WRITERS || (value.advanceToken !== null && !validToken(value.advanceToken))) return
  const week = value.week
  const writers = decodeWriters(value.writers, week)
  if (!writers) return
  const committed = decodeCommit(value.committed, week)
  if (committed === undefined) return
  const calendarAdjustments = value.calendarAdjustments === undefined ? undefined : decodeCalendarAdjustments(value.calendarAdjustments)
  if (value.calendarAdjustments !== undefined && (week !== WEEKLY_CUP_START || !calendarAdjustments)) return
  const finalization = decodeFinalization(value.finalization, week)
  if (value.finalization !== undefined && !finalization) return
  const state: CupLifecycle = { week, writers, advanceToken: value.advanceToken, committed,
    ...(calendarAdjustments === undefined ? {} : { calendarAdjustments }), ...(finalization ? { finalization } : {}) }
  return validLegacyClosure(state) && validFinalization(state) ? state : undefined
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
  if (writer.proof) return
  return reserveWriter(state, writer)
}

function sameWriter(left: CupWriter, right: CupWriter): boolean {
  if (left.week !== right.week || left.purpose !== right.purpose) return false
  if (left.proof && right.proof) return sameCupProofReservation(left.proof, right.proof)
  return !left.proof && !right.proof
}

function reserveWriter(state: CupLifecycle, writer: CupWriter): CupLifecycle | undefined {
  if (!decodeWriter(writer, state.week) || state.advanceToken !== null) return
  const existing = state.writers.find(value => value.token === writer.token)
  if (existing) return sameWriter(existing, writer) ? state : undefined
  if (state.finalization && writer.week === state.week) return
  if (state.committed && (writer.week !== state.committed.plan.next.week || writer.purpose !== 'score' ||
      writer.token === state.committed.token)) return
  if (state.writers.length >= MAX_WRITERS) return
  return { ...state, writers: [...state.writers, writer] }
}

/** An accepted proof starts as a durable, non-expiring writer. Only its exact
 * reservation can authorize recovery after the effective competition deadline. */
export function reserveCupProofWriter(state: CupLifecycle, token: string, proof: CupProofReservation,
  identity: CupClosingIdentity, now: number): CupLifecycle | undefined {
  if (!decodeCupProofReservation(proof) || !decodeCupClosingIdentity(identity) ||
      state.week !== identity.week || proof.revision !== identity.revision || proof.receivedAt >= identity.endsAt ||
      !Number.isSafeInteger(now) || now < proof.receivedAt) return
  const writer: CupWriter = { token, week: state.week, purpose: 'score', reservedAt: proof.receivedAt, writing: true, proof }
  if (state.writers.some(item => item.token === token)) return reserveWriter(state, writer)
  if (now >= identity.endsAt || state.writers.some(item => item.week === state.week && item.purpose === 'schedule')) return
  if (state.writers.some(item => item.proof?.userId === proof.userId && item.proof.jobId === proof.jobId)) return
  return reserveWriter(state, writer)
}

/** The persistence adapter must prove a durable terminal outcome before calling
 * this exact-identity release. Ordinary score-writer cleanup cannot release proofs. */
export function resolveCupProofWriter(state: CupLifecycle, token: string, proof: CupProofReservation): CupLifecycle | undefined {
  const existing = state.writers.find(writer => writer.token === token)
  if (!existing) return state
  if (!existing.proof || !sameCupProofReservation(existing.proof, proof)) return
  return removeWriter(state, token)
}

export function beginCupFinalization(state: CupLifecycle, identity: CupClosingIdentity, now: number): CupLifecycle | undefined {
  if (!decodeCupClosingIdentity(identity) || identity.week !== state.week || !Number.isSafeInteger(now) ||
      now < identity.endsAt || state.committed || state.advanceToken !== null) return
  if (state.finalization) return sameCupClosingIdentity(state.finalization, identity) ? state : undefined
  const next: CupLifecycle = { ...state, finalization: identity }
  return validFinalization(next) ? next : undefined
}

export function commitCupFinalization(state: CupLifecycle, identity: CupClosingIdentity, frozenTimes: readonly number[]): CupLifecycle | undefined {
  if (state.committed) return commitAdvancedFinalization(state, identity, frozenTimes)
  const current = state.finalization
  if (!current || !sameCupClosingIdentity(current, identity) || !validFrozenCupTimes(frozenTimes)) return
  if (current.frozenTimes !== undefined) return state
  if (state.writers.some(writer => writer.week === state.week)) return
  return { ...state, finalization: { ...current, frozenTimes: [...frozenTimes] } }
}
function commitAdvancedFinalization(state: CupLifecycle, identity: CupClosingIdentity,
  frozenTimes: readonly number[]): CupLifecycle | undefined {
  const committed = state.committed
  if (!committed || !sameCupClosingIdentity(committed.plan.previous, identity) || !validFrozenCupTimes(frozenTimes)) return
  if (committed.frozenTimes !== undefined) return state
  if (!committed.verifiedPending || state.writers.some(writer => writer.week === state.week)) return
  const { verifiedPending: _pending, ...closed } = committed
  return { ...state, committed: { ...closed, frozenTimes: [...frozenTimes] } }
}

/** Atomic early rollover of a verified event. Accepted proofs survive, but
 * no new previous-week writers may enter after this transition. */
export function advanceVerifiedCup(state: CupLifecycle, token: string, plan: EarlyCupAdvance): CupLifecycle | undefined {
  if (state.committed) return state.committed.token === token ? state : undefined
  if (!validToken(token) || state.advanceToken !== null || state.finalization || !decodeEarlyAdvance(plan, state.week)) return
  const committed = { token, plan, verifiedPending: true as const }
  if (state.writers.some(writer => writer.week !== state.week || !writer.proof || !validCommittedWriter(committed, writer))) return
  return { ...state, committed }
}

export function releaseCupWriter(state: CupLifecycle, token: string): CupLifecycle {
  if (state.writers.some(writer => writer.token === token && writer.proof))
    throw new Error('Proof writers require durable terminal resolution.')
  return removeWriter(state, token)
}
function removeWriter(state: CupLifecycle, token: string): CupLifecycle {
  const writers = state.writers.filter(writer => writer.token !== token)
  return writers.length === state.writers.length ? state : { ...state, writers }
}
export function reserveCupAdvance(state: CupLifecycle, token: string): CupLifecycle | undefined {
  if (!validToken(token) || state.writers.length || state.committed || state.finalization) return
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
