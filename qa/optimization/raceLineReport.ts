import { createHash } from 'node:crypto'
import { MAX_LINE_ATTEMPTS, type SearchObserver } from '@/application/calibration/lineSearch'
import { discoverRaceLine } from '@/application/calibration/raceLineSearch'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import { isCarId, type CarId } from '@/domain/carId'
import type { Track } from '@/domain/model'
import { MAX_CUP_ROUNDS } from '@/domain/race/cupLineup'
import { MAX_CUP_ROUND_LAPS } from '@/domain/race/cupRoundSettings'
import { isRaceLapCount } from '@/domain/race/raceLaps'
import { freezeCupCourse } from '@/domain/race/remoteCupCourse'
import { MAX_REPLAY_BYTES, REPLAY_VERSION, ReplayControls, type ReplaySetup } from '@/domain/race/replayContract'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { simulateReplay } from '../../apps/api/validation/race-verifier'

const OFFLINE_ATTEMPT_ID = '00000000-0000-0000-0000-000000000000'
const PERCENT = 100
const SEED_DIGITS = 8

export interface RaceLineOptions {
  readonly revision: string
  readonly car: CarId
  readonly laps: number
  readonly goal: SearchObserver['goal']
  readonly budget: number
}

export interface RaceLineProgress {
  readonly phase: 'search' | 'verify' | 'complete'
  readonly round: number
  readonly rounds: number
  readonly name: string
  readonly attempts: number
  readonly budget: number
  readonly bestMicros: number | null
  readonly roundPercent: number
  readonly overallPercent: number
}

interface ReportOptions extends RaceLineOptions {
  readonly onProgress?: (progress: RaceLineProgress) => void
}

type SearchResult = Pick<ReturnType<typeof discoverRaceLine>, 'work' | 'attempts' | 'convergence' | 'seedMicros' | 'best'>
interface CourseInput {
  readonly track: Track
  readonly sourceDigest: string
  readonly courseDigest: string
  readonly content: string
}

interface Dependencies {
  readonly search: (track: Track, car: CarId, laps: number, budget: number, observer: SearchObserver) => SearchResult
  readonly replay: typeof simulateReplay
}

const production: Dependencies = { search: discoverRaceLine, replay: simulateReplay }

function boundedCount(value: number, maximum: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= maximum
}

export function validateRaceLineOptions(count: number, options: RaceLineOptions): void {
  if (!boundedCount(count, MAX_CUP_ROUNDS))
    throw new RangeError(`Select 1–${MAX_CUP_ROUNDS} Race courses`)
  if (!isCarId(options.car)) throw new TypeError('Invalid Race line car')
  if (!isRaceLapCount(options.laps) || options.laps > MAX_CUP_ROUND_LAPS)
    throw new RangeError(`Race line laps must be between 1 and ${MAX_CUP_ROUND_LAPS}`)
  if (!boundedCount(options.budget, MAX_LINE_ATTEMPTS))
    throw new RangeError(`Race line budget must be between 1 and ${MAX_LINE_ATTEMPTS}`)
  if (options.goal !== 'finish' && options.goal !== 'best') throw new TypeError('Invalid Race line goal')
  if (!options.revision.trim()) throw new TypeError('Missing Race line source revision')
}

function digest(bytes: string | Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

async function prepareCourse(bytes: Uint8Array): Promise<CourseInput> {
  const sourceDigest = digest(bytes)
  const parsed = await parseSharedTrackImport(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes))
  if (!parsed.ok) throw new Error(parsed.message)
  const track = freezeCupCourse(parsed.track, `official-event-${sourceDigest}`)
  // Match private practice's production frozen course serialization.
  const content = JSON.stringify(encodeStoredCourse(track))
  return { track, content, sourceDigest, courseDigest: digest(content) }
}

function replaySetup(course: CourseInput, roundIndex: number, options: RaceLineOptions): ReplaySetup {
  return {
    car: options.car, laps: options.laps, seed: Number.parseInt(course.courseDigest.slice(0, SEED_DIGITS), 16),
    cup: { attemptId: OFFLINE_ATTEMPT_ID, revision: course.courseDigest, roundIndex, lighting: 'day', weather: 'clear' },
  }
}

async function verifyWinner(course: CourseInput, setup: ReplaySetup, best: NonNullable<SearchResult['best']>, replay: Dependencies['replay']) {
  const recorder = new ReplayControls()
  for (const input of best.inputs) recorder.append(input.steering, input.throttle, input.braking)
  const controls = recorder.snapshot()
  const envelope = { version: REPLAY_VERSION, sessionId: OFFLINE_ATTEMPT_ID, controls }
  if (Buffer.byteLength(JSON.stringify(envelope), 'utf8') > MAX_REPLAY_BYTES)
    throw new Error('Race line exceeded replay proof byte budget')
  const verified = await replay(course.content, setup, controls)
  if (!verified.finished || verified.timeMicros !== best.timeMicros || verified.ticks !== best.inputs.length)
    throw new Error(`Race line failed independent Cup replay: ${course.track.name}`)
}

function progressReporter(course: CourseInput, index: number, rounds: number, options: ReportOptions) {
  const { budget, onProgress } = options
  return (phase: RaceLineProgress['phase'], attempts: number, bestMicros: number | null) => {
    // Early finish consumes only the actual attempts, then closes the remaining
    // allocation after replay. Never report 100% while a witness is pending.
    const fraction = phase === 'complete' ? 1 : Math.min((PERCENT - 1) / PERCENT, attempts / budget)
    onProgress?.({
      phase, round: index + 1, rounds, name: course.track.name, attempts, budget, bestMicros,
      roundPercent: Math.floor(fraction * PERCENT), overallPercent: Math.floor((index + fraction) / rounds * PERCENT),
    })
  }
}

function validateSearchResult(result: SearchResult, options: RaceLineOptions): void {
  if (result.attempts < 1 || result.attempts > options.budget || result.convergence.length !== result.attempts ||
      result.convergence.at(-1) !== (result.best?.timeMicros ?? null)) throw new Error('Invalid Race line search result')
  if (result.attempts < options.budget && (options.goal !== 'finish' || !result.best))
    throw new Error('Incomplete Race line search')
}

async function searchCourse(course: CourseInput, index: number, rounds: number, options: ReportOptions, dependencies: Dependencies) {
  const progress = progressReporter(course, index, rounds, options)
  const { car, laps, goal, budget } = options
  const result = dependencies.search(course.track, car, laps, budget, {
    goal, onAttempt: (attempts, best) => progress('search', attempts, best),
  })
  validateSearchResult(result, options)
  if (result.best) {
    progress('verify', result.attempts, result.best.timeMicros)
    await verifyWinner(course, replaySetup(course, index, options), result.best, dependencies.replay)
  }
  progress('complete', result.attempts, result.best?.timeMicros ?? null)
  const { work, attempts, convergence, seedMicros, best } = result
  return { name: course.track.name, trackId: course.track.id,
    sourceDigest: course.sourceDigest, courseDigest: course.courseDigest, work, attempts, convergence, seedMicros, best }
}

/** Offline evidence only: no session issuance, certificate, player score or publication. */
export async function buildRaceLineReport(inputs: readonly Uint8Array[], options: ReportOptions, dependencies = production) {
  validateRaceLineOptions(inputs.length, options)
  const prepared = await Promise.all(inputs.map(prepareCourse))
  if (new Set(prepared.map(course => course.sourceDigest)).size !== prepared.length)
    throw new Error('Race courses must be distinct source revisions')
  const courses = []
  for (const [index, course] of prepared.entries())
    courses.push(await searchCourse(course, index, prepared.length, options, dependencies))
  const { revision, car, laps, goal, budget } = options
  return { version: 1 as const, evidence: 'offline-cup-replay' as const, revision, car, laps, goal, budget,
    build: 'stock' as const, lighting: 'day' as const, weather: 'clear' as const, courses }
}
