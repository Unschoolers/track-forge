import { type DriftBest, type DriftBestStore, type DriftBestTarget, improvesDriftBest } from '@/application/ports/driftBestStore'
import { readStorageValue, type KeyValueStore } from '@/application/ports/storage'
import { MAX_DRIFT_SECONDS, MIN_DRIFT_SECONDS } from '@/domain/race/driftLayouts'
import { driftOwnerKey } from '@/infrastructure/storage/storageKeys'

const FORMAT_VERSION = 1
const MAX_TARGET_KEY_LENGTH = 256
const MAX_BEST_STORAGE_LENGTH = 1024
// The 3× chain caps scoring at 300 points per second.
const MAX_SCORE_PER_SECOND = 300

interface StoredEnvelope {
  readonly version: typeof FORMAT_VERSION
  readonly best: DriftBest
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

function keyFor(owner: string, target: DriftBestTarget): string {
  const prefix = driftOwnerKey('adminDriftBests', owner)
  if (!validTarget(target)) throw new TypeError('Invalid Drift best target.')
  try {
    return `${prefix}:${encodeURIComponent(target.key)}`
  } catch {
    throw new TypeError('Invalid Drift best target.')
  }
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
