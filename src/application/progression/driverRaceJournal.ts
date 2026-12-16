import type { KeyValueStore } from '@/application/ports/storage'
import { isCarId, type CarId } from '@/domain/carId'
import { isGhostOrigin, type GhostOrigin } from '@/domain/race/ghostRaceConditions'
import { validDriverCourse } from '@/domain/progression/driverXp'
import type { RaceResult, RaceSessionSnapshot } from '@/application/race/raceSessionTypes'
import { courseIdentity } from '@/application/race/raceRecords'
import { ghostRaceOutcome } from '@/application/race/ghostRaceOutcome'
import { decodeCareerReceipt, type CareerRaceReceipt, type CareerRaceStart } from './driverRaceTransport'
import type { driverRaceFacts } from './driverRaceFacts'

const LIMIT = 10
const STATUSES = ['submitted', 'confirmed', 'confirmed-refresh-failed', 'offline', 'course-too-short',
  'authorization-failed', 'authorization-missing', 'ineligible', 'finish-unconfirmed'] as const
export type CareerDiagnosticStatus = (typeof STATUSES)[number]
const MODES = ['normal', 'ghost', 'time-trial'] as const
const OUTCOMES = ['finished', 'water', 'abandoned'] as const
const GHOST_OUTCOMES = ['won', 'lost', 'tied'] as const

export interface CareerDiagnosticFacts {
  readonly id: string
  readonly at: number
  readonly course: string
  readonly car: CarId
  readonly mode: CareerRaceStart['mode']
  readonly outcome: RaceResult['outcome']
  readonly playerTime: number | null
  readonly ghostTime: number | null
  readonly personalGhostTime?: number
  readonly ghostOrigin: GhostOrigin | null
  readonly ghostOutcome: (typeof GHOST_OUTCOMES)[number] | null
  readonly recoveryFree: boolean | null
  readonly personalGhostBeaten: boolean | null
  readonly raceId: string | null
}

export interface CareerRaceDiagnostic extends CareerDiagnosticFacts {
  readonly status: CareerDiagnosticStatus
  readonly receipt?: CareerRaceReceipt
}

export interface CareerRaceDiagnostics {
  readonly recent: readonly CareerRaceDiagnostic[]
  readonly storageError: 'invalid-storage' | 'write-failed' | null
}

export function careerDiagnosticFacts(snapshot: RaceSessionSnapshot, id: string, raceId: string | undefined,
  facts: ReturnType<typeof driverRaceFacts>): CareerDiagnosticFacts | undefined {
  const { track, setup, result, ghostOrigin } = snapshot
  if (!track || !setup || !result) return undefined
  const mode = setup.mode ?? 'normal'
  if (mode !== 'normal' && mode !== 'ghost' && mode !== 'time-trial') return undefined
  return { id, at: Date.now(), course: courseIdentity(track), car: setup.car, mode, outcome: result.outcome,
    playerTime: result.playerTime, ghostTime: result.ghostTime ?? null, ghostOrigin: ghostOrigin ?? null,
    ...(snapshot.personalGhostTime !== undefined ? { personalGhostTime: snapshot.personalGhostTime } : {}),
    ghostOutcome: ghostRaceOutcome(result) ?? null, recoveryFree: facts?.recoveryFree ?? null,
    personalGhostBeaten: facts?.beatPersonalGhost ?? null, raceId: raceId ?? null }
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function oneOf<T extends string>(value: unknown, choices: readonly T[]): value is T {
  return choices.some(choice => choice === value)
}

function uuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
}

function nullableTime(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value > 0)
}

function nullableBoolean(value: unknown): value is boolean | null {
  return value === null || typeof value === 'boolean'
}

function personalTarget(value: unknown): { personalGhostTime?: number } {
  if (value === undefined) return {}
  if (!nullableTime(value) || value === null) throw new Error('Invalid personal ghost target.')
  return { personalGhostTime: value }
}

function decodeFacts(raw: Record<string, unknown>): CareerDiagnosticFacts {
  const { id, at, course, car, mode, outcome, playerTime, ghostTime, ghostOrigin, ghostOutcome,
    recoveryFree, personalGhostBeaten, raceId } = raw
  if (!uuid(id) || typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0 ||
      !validDriverCourse(course) || !isCarId(car) || !oneOf(mode, MODES) || !oneOf(outcome, OUTCOMES))
    throw new Error('Invalid Career diagnostic identity.')
  if (!nullableTime(playerTime) || !nullableTime(ghostTime) || (ghostOrigin !== null && !isGhostOrigin(ghostOrigin)) ||
      (ghostOutcome !== null && !oneOf(ghostOutcome, GHOST_OUTCOMES)) || !nullableBoolean(recoveryFree) ||
      !nullableBoolean(personalGhostBeaten) || (raceId !== null && !uuid(raceId)))
    throw new Error('Invalid Career diagnostic facts.')
  return { id, at, course, car, mode, outcome, playerTime, ghostTime, ghostOrigin, ghostOutcome, ...personalTarget(raw.personalGhostTime),
    recoveryFree, personalGhostBeaten, raceId }
}

function decodeEntry(raw: unknown): CareerRaceDiagnostic {
  if (!object(raw) || !oneOf(raw.status, STATUSES)) throw new Error('Invalid Career diagnostic status.')
  const facts = decodeFacts(raw)
  const receipt = raw.receipt === undefined ? undefined : decodeCareerReceipt(raw.receipt, facts.raceId ?? '')
  return { ...facts, status: raw.status, ...(receipt ? { receipt } : {}) }
}

/** Diagnostic-only history. No replay, authorization, credentials or account identifier is exported. */
export class DriverRaceJournal {
  private owner: string | undefined
  private recent: CareerRaceDiagnostic[] = []
  private storageError: CareerRaceDiagnostics['storageError'] = null

  constructor(private readonly storage?: KeyValueStore) {}

  private key(owner: string): string { return `trackforge-career-diagnostics-v1:${owner}` }

  private load(owner: string): void {
    if (this.owner === owner) return
    this.owner = owner
    this.recent = []
    this.storageError = null
    const saved = this.storage?.get(this.key(owner))
    if (!saved) return
    try {
      const raw: unknown = JSON.parse(saved)
      if (!Array.isArray(raw) || raw.length > LIMIT) throw new Error('Invalid Career diagnostic history.')
      this.recent = raw.map(decodeEntry)
    } catch {
      this.storageError = 'invalid-storage'
      console.warn('Career diagnostic history could not be decoded.')
    }
  }

  record(owner: string, entry: CareerRaceDiagnostic): void {
    this.load(owner)
    this.recent = [...this.recent.filter(item => item.id !== entry.id), entry]
      .sort((a, b) => a.at - b.at).slice(-LIMIT)
    if (this.storage && !this.storage.set(this.key(owner), JSON.stringify(this.recent))) {
      this.storageError = 'write-failed'
      console.warn('Career diagnostic history could not be saved.')
    } else if (this.storageError === 'write-failed') this.storageError = null
  }

  history(owner: string): CareerRaceDiagnostics {
    this.load(owner)
    return { recent: [...this.recent], storageError: this.storageError }
  }
}
