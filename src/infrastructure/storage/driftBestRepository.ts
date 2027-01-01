import { type DriftBest, type DriftBestStore, type DriftBestTarget, improvesDriftBest } from '@/application/ports/driftBestStore'
import { readStorageValue, type KeyValueStore } from '@/application/ports/storage'
import { isCarId, type CarId } from '@/domain/model'
import { MAX_DRIFT_SECONDS, MIN_DRIFT_SECONDS } from '@/domain/race/driftLayouts'
import { MAX_GHOST_FRAMES, type GhostFrame } from '@/application/race/ghostReplay'
import { freezeDriftGhost, MAX_DRIFT_GHOST_SCORES, type DriftGhostRun } from '@/application/race/driftGhost'
import { driftOwnerKey } from '@/infrastructure/storage/storageKeys'

const FORMAT_VERSION = 1
const MAX_TARGET_KEY_LENGTH = 256
const MAX_BEST_STORAGE_LENGTH = 1024
const MAX_DRIFT_GHOST_STORAGE_LENGTH = 1_000_000
// The 3× chain caps scoring at 300 points per second.
const MAX_SCORE_PER_SECOND = 300

interface StoredEnvelope {
  readonly version: typeof FORMAT_VERSION
  readonly best: DriftBest
}

interface StoredGhostEnvelope {
  readonly version: typeof FORMAT_VERSION
  readonly run: DriftGhostRun
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validTarget(target: unknown): target is DriftBestTarget {
  return isRecord(target) && typeof target.key === 'string' && target.key.length > 0 &&
    target.key.length <= MAX_TARGET_KEY_LENGTH && target.key.trim() === target.key &&
    typeof target.seconds === 'number' && Number.isSafeInteger(target.seconds) &&
    target.seconds >= MIN_DRIFT_SECONDS && target.seconds <= MAX_DRIFT_SECONDS
}

function validBest(value: unknown, seconds: number): value is DriftBest {
  if (!isRecord(value) || typeof value.score !== 'number' || !Number.isSafeInteger(value.score) ||
      value.score < 0 || value.score > seconds * MAX_SCORE_PER_SECOND || typeof value.elapsed !== 'number' ||
      !Number.isFinite(value.elapsed) || value.elapsed <= 0 || value.elapsed >= seconds) return false
  return true
}

const MIN_GHOST_FRAMES = 2
const SCORE_PAIR_LENGTH = 2

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function validGhostFrame(value: unknown): value is GhostFrame {
  return isRecord(value) && finite(value.t) && value.t >= 0 && finite(value.x) && finite(value.y) &&
    finite(value.z) && finite(value.angle) && (value.structureRunId === null || typeof value.structureRunId === 'string') &&
    (value.cut === undefined || typeof value.cut === 'boolean')
}

function validGhostFrames(value: unknown, time: number): value is readonly GhostFrame[] {
  if (!Array.isArray(value) || value.length < MIN_GHOST_FRAMES || value.length > MAX_GHOST_FRAMES) return false
  let previous = -1
  for (const frame of value) {
    if (!validGhostFrame(frame) || frame.t <= previous || frame.t > time) return false
    previous = frame.t
  }
  return value[0]?.t === 0 && previous === time
}

function validScore(value: unknown): value is number {
  return finite(value) && Number.isSafeInteger(value) && value >= 0 && value <= MAX_DRIFT_SECONDS * MAX_SCORE_PER_SECOND
}

function validPair(value: unknown, time: number, previousTime: number, previousScore: number): value is readonly [number, number] {
  if (!Array.isArray(value) || value.length !== SCORE_PAIR_LENGTH) return false
  const [at, points] = value
  return finite(at) && at > previousTime && at <= time && validScore(points) && points >= previousScore
}

function validGhostScores(value: unknown, time: number, score: number): value is DriftGhostRun['scores'] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_DRIFT_GHOST_SCORES) return false
  let previousTime = -1
  let previousScore = -1
  for (const pair of value) {
    if (!validPair(pair, time, previousTime, previousScore)) return false
    previousTime = pair[0]
    previousScore = pair[1]
  }
  return value[0]?.[0] === 0 && value[0]?.[1] === 0 && previousScore === score
}

function validGhost(value: unknown): value is DriftGhostRun {
  return isRecord(value) && isCarId(value.car) && finite(value.time) && value.time > 0 &&
    value.time <= MAX_DRIFT_SECONDS && validScore(value.score) && value.score > 0 &&
    validGhostFrames(value.frames, value.time) && validGhostScores(value.scores, value.time, value.score)
}

function keyFor(owner: string, target: DriftBestTarget): string {
  const prefix = driftOwnerKey('adminDriftBests', owner)
  if (!validTarget(target)) throw new TypeError('Invalid Drift best target.')
  try {
    return `${prefix}:${encodeURIComponent(target.key)}`
  } catch {
    throw new TypeError('Invalid Drift best target.')
  }
}

function ghostKeyFor(owner: string, course: string, car: CarId): string {
  if (typeof course !== 'string' || course.length === 0 || course.length > MAX_TARGET_KEY_LENGTH || course.trim() !== course ||
      !isCarId(car)) throw new TypeError('Invalid Drift ghost target.')
  try {
    return `${driftOwnerKey('adminDriftBests', owner)}:solo-ghost:${encodeURIComponent(course)}:${car}`
  } catch {
    throw new TypeError('Invalid Drift ghost target.')
  }
}

function readGhost(storage: KeyValueStore, key: string, car: CarId): DriftGhostRun | null {
  let raw: string | null | undefined
  try {
    raw = readStorageValue(storage, key)
  } catch {
    throw new Error('Could not read saved Drift ghost.')
  }
  if (raw === null) return null
  if (raw === undefined || raw.length > MAX_DRIFT_GHOST_STORAGE_LENGTH) throw new Error('Could not read saved Drift ghost.')
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new Error('Saved Drift ghost data is invalid.')
  }
  if (!isRecord(value) || value.version !== FORMAT_VERSION || !validGhost(value.run) || value.run.car !== car) {
    throw new Error('Saved Drift ghost data is invalid.')
  }
  const { time, frames, score, scores } = value.run
  return freezeDriftGhost({ car, time, frames, score, scores })
}

function parse(raw: string | null | undefined, seconds: number): DriftBest | null {
  if (raw === null) return null
  if (raw === undefined || raw.length > MAX_BEST_STORAGE_LENGTH) throw new Error('Could not read saved Drift best.')
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new Error('Saved Drift best data is invalid.')
  }
  if (!isRecord(value) || value.version !== FORMAT_VERSION || !validBest(value.best, seconds)) {
    throw new Error('Saved Drift best data is invalid.')
  }
  return freezeBest(value.best)
}

function freezeBest(best: DriftBest): DriftBest {
  return Object.freeze({ score: best.score, elapsed: best.elapsed })
}

function readBest(storage: KeyValueStore, key: string, seconds: number): DriftBest | null {
  let raw: string | null | undefined
  try {
    raw = readStorageValue(storage, key)
  } catch {
    throw new Error('Could not read saved Drift best.')
  }
  return parse(raw, seconds)
}

export class BrowserDriftBestRepository implements DriftBestStore {
  constructor(private readonly storage: KeyValueStore) {}

  load(owner: string, target: DriftBestTarget): DriftBest | null {
    const key = keyFor(owner, target)
    return readBest(this.storage, key, target.seconds)
  }

  loadGhost(owner: string, course: string, car: CarId): DriftGhostRun | null {
    return readGhost(this.storage, ghostKeyFor(owner, course, car), car)
  }

  recordGhost(owner: string, course: string, run: DriftGhostRun): void {
    const key = ghostKeyFor(owner, course, run.car)
    if (!validGhost(run)) throw new TypeError('Invalid Drift ghost.')
    const previous = readGhost(this.storage, key, run.car)
    if (previous && (run.score < previous.score || run.score === previous.score && run.time >= previous.time)) return
    const value: StoredGhostEnvelope = { version: FORMAT_VERSION, run }
    const serialized = JSON.stringify(value)
    if (serialized.length > MAX_DRIFT_GHOST_STORAGE_LENGTH || !this.storage.set(key, serialized)) {
      throw new Error('Could not save Drift ghost on this device.')
    }
  }

  record(owner: string, target: DriftBestTarget, candidate: DriftBest) {
    const key = keyFor(owner, target)
    if (!validBest(candidate, target.seconds)) throw new TypeError('Invalid Drift best.')

    // Read the latest durable value at result time so a stale menu snapshot cannot overwrite it.
    const previous = readBest(this.storage, key, target.seconds)
    if (previous && !improvesDriftBest(candidate, previous)) {
      return Object.freeze({ best: previous, improved: false })
    }

    const best = freezeBest(candidate)
    const envelope: StoredEnvelope = { version: FORMAT_VERSION, best }
    if (!this.storage.set(key, JSON.stringify(envelope))) {
      throw new Error('Could not save Drift best on this device.')
    }
    return Object.freeze({ best, improved: true, ...(previous ? { previous } : {}) })
  }
}
