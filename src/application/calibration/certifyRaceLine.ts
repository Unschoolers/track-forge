import { matchesPracticeCalibration, type MixedCupCalibration } from '@/domain/race/mixedCup'
import { isCarId, type CarId } from '@/domain/carId'
import { MAX_CUP_ROUNDS } from '@/domain/race/cupLineup'
import { MAX_CUP_ROUND_LAPS, decodeCupRoundSettings, type CupRoundSettings } from '@/domain/race/cupRoundSettings'
import type { DriverInput } from '@/domain/race/raceState'
import { decodeReplaySetup, MAX_REPLAY_BYTES, MAX_REPLAY_TICKS, REPLAY_VERSION, ReplayControls, type ReplayControl,
  type ReplaySetup } from '@/domain/race/replayContract'

export interface RaceLineCertificationOptions {
  readonly request: (body: Record<string, unknown>) => Promise<unknown>
  readonly draftId: string
  readonly round: number
  readonly car: CarId
  readonly calibration?: MixedCupCalibration | undefined
  readonly settings: CupRoundSettings
  /** Immutable Cup snapshot revision, distinct from the private course digest. */
  readonly revision: string
  readonly inputs: readonly DriverInput[]
  readonly signal?: AbortSignal
}

type PracticeStatus =
  | { readonly status: 'issued'; readonly session: unknown }
  | { readonly status: 'verified'; readonly timeMicros: number; readonly driftPoints?: number }
  | { readonly status: 'pending' | 'rejected' }

const POLL_INTERVAL_MS = 3000
const MAX_PENDING_POLLS = 40
const SESSION_ID_PLACEHOLDER = '00000000-0000-0000-0000-000000000000'

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid private practice response.')
  return value as Record<string, unknown>
}

function digest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

function sessionId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)
}

function status(value: unknown): PracticeStatus {
  const row = record(value)
  if (row.status === 'issued') return { status: 'issued', session: row.session }
  if (row.status === 'pending' || row.status === 'rejected') return { status: row.status }
  if (row.status === 'verified' && typeof row.timeMicros === 'number' && Number.isSafeInteger(row.timeMicros) && row.timeMicros > 0) {
    if (row.driftPoints === undefined) return { status: 'verified', timeMicros: row.timeMicros }
    if (typeof row.driftPoints === 'number' && Number.isSafeInteger(row.driftPoints))
      return { status: 'verified', timeMicros: row.timeMicros, driftPoints: row.driftPoints }
  }
  throw new Error('Invalid private practice response.')
}

function validIdentity(options: RaceLineCertificationOptions): boolean {
  const { draftId, revision, round, car, settings } = options
  return digest(draftId) && digest(revision) && Number.isInteger(round) && round >= 0 && round < MAX_CUP_ROUNDS &&
    isCarId(car) && !!decodeCupRoundSettings([settings], 1) && settings.laps <= MAX_CUP_ROUND_LAPS
}

function expectedSeconds(options: RaceLineCertificationOptions) {
  return options.round === 1 ? options.calibration?.driftSeconds : undefined
}

function matchesSetup(setup: ReplaySetup | undefined, options: RaceLineCertificationOptions): boolean {
  const { car, settings, revision, round } = options
  if (!setup) return false
  const cup = setup.cup
  return !!cup && !setup.playerTuning && setup.car === car && setup.laps === settings.laps &&
    cup.driftSeconds === expectedSeconds(options) &&
    cup.revision === revision && cup.roundIndex === round && cup.weather === settings.weather && cup.lighting === settings.lighting
}

function expiresAt(value: Record<string, unknown>): number {
  const { issuedAt, expiresAt } = value
  if (typeof issuedAt !== 'number' || typeof expiresAt !== 'number' || !Number.isSafeInteger(issuedAt) ||
      !Number.isSafeInteger(expiresAt) || issuedAt < 0 || expiresAt <= issuedAt) throw new Error('Invalid private practice session window.')
  return expiresAt
}

function readIssuedSessionId(value: unknown, options: RaceLineCertificationOptions): string {
  const row = record(value)
  if (!sessionId(row.sessionId) || !digest(row.trackId) || !digest(row.revision) || !digest(row.physicsVersion)) {
    throw new Error('Invalid private practice session identity.')
  }
  if (!matchesSetup(decodeReplaySetup(row.setup), options)) throw new Error('Private practice session no longer matches this Cup round.')
  if (Date.now() >= expiresAt(row)) throw new Error('Private practice session expired. Start a new session.')
  return row.sessionId
}

function encodeProof(id: string, controls: readonly ReplayControl[]): string {
  const raw = JSON.stringify({ version: REPLAY_VERSION, sessionId: id, controls })
  // The checked envelope contains only ASCII numbers, UUID and fixed property names.
  if (raw.length > MAX_REPLAY_BYTES) throw new Error('Race line proof exceeds the replay byte limit.')
  return raw
}

function controlRows(inputs: readonly DriverInput[]): readonly ReplayControl[] {
  if (!inputs.length || inputs.length > MAX_REPLAY_TICKS) throw new RangeError('Race line exceeds the replay tick limit.')
  const recorder = new ReplayControls()
  for (const input of inputs) {
    if (!input || Object.keys(input).length !== 3 || typeof input.braking !== 'boolean' ||
        !Object.hasOwn(input, 'steering') || !Object.hasOwn(input, 'throttle') || !Object.hasOwn(input, 'braking')) throw new Error('Invalid Race line control.')
    recorder.append(input.steering, input.throttle, input.braking)
  }
  const rows = recorder.snapshot()
  encodeProof(SESSION_ID_PLACEHOLDER, rows)
  return rows
}

function delay(milliseconds: number, signal: AbortSignal | undefined): Promise<void> {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, milliseconds)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function requestStatus(options: RaceLineCertificationOptions, body: Record<string, unknown>): Promise<PracticeStatus> {
  options.signal?.throwIfAborted()
  const response = await options.request(body)
  options.signal?.throwIfAborted()
  return status(response)
}

async function verifiedResult(options: RaceLineCertificationOptions, first: PracticeStatus): Promise<{ timeMicros: number }> {
  let response = first
  for (let poll = 0; response.status === 'pending' && poll < MAX_PENDING_POLLS; poll++) {
    await delay(POLL_INTERVAL_MS, options.signal)
    response = await requestStatus(options, { action: 'line-resume', id: options.draftId, round: options.round })
  }
  options.signal?.throwIfAborted()
  if (response.status === 'verified') {
    if (!matchesPracticeCalibration(options.calibration, options.round, response)) throw new Error('Server result differs from the frozen target.')
    return { timeMicros: response.timeMicros }
  }
  if (response.status === 'rejected') throw new Error('Private practice proof was rejected.')
  if (response.status === 'pending') throw new Error('Private practice proof is still pending. Resume certification later.')
  throw new Error('Private practice session changed during certification.')
}

export async function certifyRaceLine(input: RaceLineCertificationOptions): Promise<{ timeMicros: number }> {
  const options = { ...input, settings: { ...input.settings } }
  options.signal?.throwIfAborted()
  if (!validIdentity(options)) throw new Error('Invalid Race line Cup round.')
  const controls = controlRows(options.inputs)
  const first = await requestStatus(options, { action: 'line-start', id: options.draftId, round: options.round })
  if (first.status !== 'issued') return verifiedResult(options, first)
  const sessionId = readIssuedSessionId(first.session, options)
  const raw = encodeProof(sessionId, controls)
  const submission = await requestStatus(options, { action: 'line-submit', id: options.draftId, sessionId, raw })
  return verifiedResult(options, submission)
}
