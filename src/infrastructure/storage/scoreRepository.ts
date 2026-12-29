import { createPlayerTuning, type PlayerTuning } from '@/domain/race/playerTuning'
import {
  readStorageValue,
  type KeyValueStore,
  type ScoreEntry,
  type ScoreStore,
} from '@/application/ports/storage'
import {
  isCarId,
  isDifficultyId,
  type TrackId,
} from '@/domain/model'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'
import { isRecordBank, parseRecordBank } from './raceRecordBank'

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function decodeScoreCategory(raw: unknown): ScoreEntry['category'] {
  if (!raw || typeof raw !== 'object') return undefined
  const category = raw as Record<string, unknown>
  if (typeof category.course !== 'string' || !category.course.length ||
      typeof category.laps !== 'number' || !Number.isInteger(category.laps) || category.laps <= 0 ||
      (category.mode !== 'normal' && category.mode !== 'ghost' && category.mode !== 'time-trial')) return undefined
  return { course: category.course, laps: category.laps, mode: category.mode,
    ...(category.routeKind === 'point-to-point' ? { routeKind: 'point-to-point' as const } : {}) }
}

function decodeScore(value: unknown): ScoreEntry | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const item = value as Record<string, unknown>
  let playerTuning: PlayerTuning | undefined
  if (item.playerTuning !== undefined) {
    try { playerTuning = createPlayerTuning(item.playerTuning) }
    catch { return undefined } // Invalid persisted build metadata is not a stock record.
  }
  const category = decodeScoreCategory(item.category)
  return isFiniteNumber(item.time) && item.time > 0 &&
    isCarId(item.car) &&
    isDifficultyId(item.difficulty) &&
    (isFiniteNumber(item.recordedAt) || isFiniteNumber(item.date))
    ? {
        time: item.time,
        ...(playerTuning ? { playerTuning } : {}),
        ...(category ? { category } : {}),
        car: item.car,
        difficulty: item.difficulty,
        recordedAt:
          typeof item.recordedAt === 'number'
            ? item.recordedAt
            : (item.date as number),
      }
    : undefined
}

// Uncategorised historical scores remain visible as legacy, not as race records.
// Explicit Simulation records must never enter the new Arcade leaderboard.
function decodeLegacyScore(raw: unknown): ScoreEntry | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const category = (raw as Record<string, unknown>).category
  if (category != null && (typeof category !== 'object' ||
      (category as Record<string, unknown>).handling !== 'arcade')) return undefined
  const score = decodeScore(raw)
  return category != null && !score?.category ? undefined : score
}

function categoryKey(score: ScoreEntry): string {
  return score.category ? JSON.stringify([score.category.course, score.category.routeKind ?? 'circuit', score.category.laps, score.category.mode, score.car, score.difficulty]) : 'legacy'
}

/** Retain the five best scores per category with one accounting pass. */
function bestScores(scores: readonly ScoreEntry[]): ScoreEntry[] {
  const keptByCategory = new Map<string, number>()
  return [...scores]
    .sort((left, right) => left.time - right.time)
    .filter((score) => {
      const category = categoryKey(score)
      const kept = keptByCategory.get(category) ?? 0
      if (kept >= 5) return false
      keptByCategory.set(category, kept + 1)
      return true
    })
}

function decodedScores(raw: unknown): ScoreEntry[] {
  return Array.isArray(raw)
    ? raw.map(decodeScore).filter((score): score is ScoreEntry => score !== undefined)
    : []
}

export class BrowserScoreRepository implements ScoreStore {
  private revision = 0

  syncRevision(): number { return this.revision }
  constructor(private readonly storage: KeyValueStore) {}

  forTrack(trackId: TrackId): readonly ScoreEntry[] {
    return bestScores(decodedScores(this.read()?.[trackId]))
  }

  forTracks(trackIds: readonly TrackId[]): ReadonlyMap<TrackId, readonly ScoreEntry[]> {
    const scores = new Map<TrackId, readonly ScoreEntry[]>()
    if (!trackIds.length) return scores
    // Scope the parsed bank to this read so concurrent writes or recovery are visible next time.
    const records = this.read()
    if (!records) return scores
    for (const id of trackIds) scores.set(id, bestScores(decodedScores(records[id])))
    return scores
  }

  /** Sync must not checkpoint a failed read as an empty list of scores. */
  forSync(trackId: TrackId): readonly ScoreEntry[] {
    const all = this.read()
    if (!all) throw new Error('Could not read saved scores.')
    return bestScores(decodedScores(all[trackId]))
  }

  record(trackId: TrackId, score: ScoreEntry): boolean {
    if (!decodeScore(score)) return false
    const all = this.read()
    if (!all) return false
    // Use this same storage snapshot rather than re-reading and re-migrating it.
    all[trackId] = bestScores([...decodedScores(all[trackId]), score])
    return this.write(all)
  }

  mergeCloudScores(trackId: TrackId, value: unknown): boolean {
    if (!Array.isArray(value) || value.length > 1000 || value.some(item => !decodeScore(item))) throw new Error('Invalid cloud scores.')
    const all = this.read()
    if (!all) return false
    const unique = new Map<string, ScoreEntry>()
    for (const score of [...decodedScores(all[trackId]), ...decodedScores(value)]) unique.set(JSON.stringify(score), score)
    const merged = bestScores([...unique.values()])
    if (JSON.stringify(all[trackId]) === JSON.stringify(merged)) return true
    all[trackId] = merged
    return this.write(all)
  }

  /** Move scores in one storage write, deduplicating retries. */
  consolidateTrack(from: TrackId, to: TrackId): boolean {
    if (from === to) return true
    const all = this.read()
    if (!all) return false
    const unique = new Map<string, ScoreEntry>()
    for (const score of [...decodedScores(all[to]), ...decodedScores(all[from])]) unique.set(JSON.stringify(score), score)
    all[to] = bestScores([...unique.values()])
    delete all[from]
    return this.write(all)
  }

  removeTrack(trackId: TrackId): boolean {
    const all = this.read()
    if (!all) return false
    delete all[trackId]
    return this.write(all)
  }

  // The migration flag is committed atomically with the records. A separate
  // marker could fail after a deletion and resurrect old scores on next load.
  private write(records: Record<string, unknown>): boolean {
    const committed = this.storage.set(STORAGE_KEYS.scores, JSON.stringify({ version: 3, records }))
    if (committed) this.revision++
    return committed
  }

  private read(): Record<string, unknown> | undefined {
    const current = parseRecordBank(readStorageValue(this.storage, STORAGE_KEYS.scores))
    if (!current) return undefined
    // Unversioned banks map track IDs (including a possible "version") to arrays.
    if (current.version !== undefined && !Array.isArray(current.version)) {
      return current.version === 3 && isRecordBank(current.records) ? current.records : undefined
    }

    const previous = parseRecordBank(readStorageValue(this.storage, 'trackforge-highscores-v2'))
    // V1 scores already merged into V2 must not be reimported after deletion.
    const migrated = readStorageValue(this.storage, 'trackforge-highscores-v1-migrated')
    if (!previous || migrated === undefined) return undefined
    const oldest = migrated === '1' ? {} : parseRecordBank(readStorageValue(this.storage, 'trackforge-highscores-v1'))
    if (!oldest) return undefined
    const merged = new Map<string, ScoreEntry[]>()
    for (const trackId of new Set([...Object.keys(oldest), ...Object.keys(previous), ...Object.keys(current)])) {
      const scores = mergeLegacyTrackScores(trackId, [[oldest, true], [previous, true], [current, false]])
      if (scores.length) merged.set(trackId, scores)
    }
    const records = Object.fromEntries(merged)
    // Keep serving the old records if storage is full; a later access retries.
    // Source keys are intentionally never removed.
    if (Object.keys(previous).length || Object.keys(oldest).length) {
      if (!this.write(records)) console.warn('Track Forge: score migration not yet persisted.')
    }
    return records
  }
}

function mergeLegacyTrackScores(trackId: string, banks: readonly (readonly [Record<string, unknown>, boolean])[]): ScoreEntry[] {
  const unique = new Map<string, ScoreEntry>()
  for (const [bank, legacy] of banks) {
    const raw = bank[trackId]
    if (!Array.isArray(raw)) continue
    for (const item of raw) {
      const score = legacy ? decodeLegacyScore(item) : decodeScore(item)
      if (!score) continue
      const identity = JSON.stringify([categoryKey(score), score.car, score.difficulty, score.time, score.recordedAt])
      unique.set(identity, score)
    }
  }
  return bestScores([...unique.values()])
}
