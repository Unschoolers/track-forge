import { isCarId } from '@/domain/carId'
import { isDifficultyId, isGhostOrigin } from '@/domain/race/ghostRaceConditions'
import { isGhostMasteryReason, validDriverCourse } from '@/domain/progression/driverXp'
import { decodeCareerRaceId, decodeCareerReceipt, decodeCareerXpBreakdown } from '@/application/progression/driverRaceTransport'
import { playerRecord, validCount, type AdminPlayerData } from '../playerData'

export interface RaceLookup { readonly mode: 'name' | 'id'; readonly value: string; readonly binding?: string }
export type RaceRequest = (action: 'list' | 'detail', body: Record<string, unknown>) => Promise<unknown>
type Data = AdminPlayerData
const PAGE_SIZE = 25
const RETENTION_LIMIT = 32
const CURSOR = /^[0-9a-f]{64}$/

export function raceBinding(value: unknown): string | undefined {
  return typeof value === 'string' && CURSOR.test(value) ? value : undefined
}

function invalid(): never { throw new Error('Invalid Race Inspector response.') }
function record(value: unknown): Data { return playerRecord(value) ?? invalid() }
function count(value: unknown): number { return validCount(value) ? value : invalid() }
function flag(value: unknown): boolean { return typeof value === 'boolean' ? value : invalid() }
function time(value: unknown): number { return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : invalid() }
function optional<T>(value: unknown, decode: (input: unknown) => T): T | undefined {
  return value === undefined ? undefined : decode(value)
}

function envelope(value: unknown) {
  const data = record(value)
  if (data.version !== 1) invalid()
  return data
}
function raceMode(value: unknown) {
  if (value === 'normal' || value === 'ghost' || value === 'time-trial') return value
  return invalid()
}
function setup(data: Data) {
  return {
    course: optional(data.course, value => validDriverCourse(value) ? value : invalid()),
    car: optional(data.car, value => isCarId(value) ? value : invalid()),
    difficulty: optional(data.difficulty, value => isDifficultyId(value) ? value : invalid()),
    mode: optional(data.mode, raceMode),
  }
}

function summary(data: Data) {
  if (data.status !== 'confirmed') invalid()
  return { status: 'confirmed' as const, raceId: decodeCareerRaceId(data),
    xp: count(data.xp), newStars: count(data.newStars), at: optional(data.at, count), ...setup(data) }
}
function targets(data: Data) {
  return { personalGhost: flag(data.personalGhost),
    ghostOrigin: optional(data.ghostOrigin, value => isGhostOrigin(value) ? value : invalid()),
    ghostTime: optional(data.ghostTime, time), personalGhostTime: optional(data.personalGhostTime, time) }
}
function authorization(value: unknown) {
  const data = record(value)
  if (data.status !== 'authorization-active' && data.status !== 'authorization-expired') invalid()
  const status: 'authorization-active' | 'authorization-expired' = data.status
  return { status, issuedAt: count(data.issuedAt), expiresAt: count(data.expiresAt), ...setup(data), ...targets(data) }
}
function objectives(value: unknown) {
  const data = record(value)
  return { win: flag(data.win), hard: flag(data.hard), clean: flag(data.clean), ghost: flag(data.ghost), allCars: flag(data.allCars) }
}
function finish(value: unknown) {
  const data = record(value)
  if (!isGhostMasteryReason(data.ghostMastery)) invalid()
  return { ...targets(data), ghostMastery: data.ghostMastery, playerTime: time(data.playerTime),
    elapsedMs: count(data.elapsedMs), competitiveWin: flag(data.competitiveWin), recoveryFree: flag(data.recoveryFree),
    ghostBeaten: flag(data.ghostBeaten), masteryBefore: objectives(data.masteryBefore), masteryAfter: objectives(data.masteryAfter) }
}

function displayName(data: Data): string {
  if (data.displayName === null) return 'Unnamed player'
  if (typeof data.displayName !== 'string' || data.displayName.length > 128) invalid()
  return data.displayName
}

export function decodeRaceList(value: unknown) {
  const data = envelope(value)
  if (data.source !== 'career-receipts' || !Array.isArray(data.receipts) || data.receipts.length > PAGE_SIZE) invalid()
  const retainedCount = count(data.retainedCount)
  const matchingCount = count(data.matchingCount)
  if (data.retentionLimit !== RETENTION_LIMIT || retainedCount > RETENTION_LIMIT || matchingCount > retainedCount ||
    data.receipts.length > matchingCount) invalid()
  const cursor = data.nextCursor
  if (cursor !== null && (typeof cursor !== 'string' || !CURSOR.test(cursor))) invalid()
  return { displayName: displayName(data), binding: raceBinding(data.binding), retainedCount, matchingCount, retentionLimit: RETENTION_LIMIT,
    receipts: data.receipts.map(item => summary(record(item))), nextCursor: cursor,
    authorization: data.authorization === null ? null : authorization(data.authorization) }
}

export function decodeRaceDetail(value: unknown, expectedId: string) {
  const data = envelope(value)
  if (data.source === 'career-receipts' && data.status === 'not-recorded')
    return { status: 'not-recorded' as const, source: 'career-receipts' as const }
  if (data.source === 'career-authorization') return { source: 'career-authorization' as const, ...authorization(data) }
  if (data.source !== 'career-receipt' || data.verification !== 'authorization-and-sanity-check') invalid()
  const receipt = summary(data)
  const totals = decodeCareerReceipt({ raceId: receipt.raceId, xp: receipt.xp, newStars: receipt.newStars, totalXp: data.totalXp }, expectedId)
  return { ...receipt, source: 'career-receipt' as const, verification: 'authorization-and-sanity-check' as const,
    totalXp: totals.totalXp, breakdown: data.breakdown === null || data.breakdown === undefined ? null : decodeCareerXpBreakdown(data.breakdown) ?? invalid(),
    finish: data.finish === null || data.finish === undefined ? null : finish(data.finish) }
}
export type RaceList = ReturnType<typeof decodeRaceList>
export type RaceDetail = ReturnType<typeof decodeRaceDetail>
export type ConfirmedRace = Extract<RaceDetail, { status: 'confirmed' }>
