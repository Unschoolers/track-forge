import { decodeGhostAppearance } from '@/domain/race/ghostAppearance'
import { isCarId } from '@/domain/carId'
import { decodeGhostRaceConditions } from '@/domain/race/ghostRaceConditions'
import { isRaceLapCount, RACE_LAP_COUNTS } from '@/domain/race/raceLaps'
import { createPlayerTuning } from '@/domain/race/playerTuning'
import type { KeyValueStore } from '@/application/ports/storage'
import { CAR_IDS, normalizeRouteKind, type Track } from '@/domain/model'
import {
  ghostRaceKey,
  MAX_GHOST_FRAMES,
  type GhostAvailability,
  type GhostFrame,
  type GhostRun,
  type GhostSetup,
  type GhostStore,
} from '@/application/race/ghostReplay'

const STORAGE_KEY = 'trackforge-ghost-runs-v2'
const LEGACY_STORAGE_KEY = 'trackforge-ghost-runs-v1'
const MAX_RUNS = 20

function cloneGhostRun(run: GhostRun): GhostRun {
  return {
    car: run.car,
    ...(run.appearance ? { appearance: { ...run.appearance } } : {}),
    ...(run.conditions ? { conditions: { ...run.conditions } } : {}),
    time: run.time,
    frames: run.frames.map(frame => ({
      t: frame.t, x: frame.x, y: frame.y, angle: frame.angle, z: frame.z,
      structureRunId: frame.structureRunId,
      ...(frame.cut === undefined ? {} : { cut: frame.cut }),
    })),
    ...(run.splits === undefined ? {} : { splits: [...run.splits] }),
    ...(run.playerTuning === undefined ? {} : { playerTuning: createPlayerTuning(run.playerTuning) }),
  }
}

function validSplits(value: GhostRun['splits'], duration: number): boolean {
  return value === undefined || (Array.isArray(value) && value.length > 0 &&
    value.every((time, index, splits) => Number.isFinite(time) && time > 0 && time <= duration &&
      (index === 0 || time >= splits[index - 1])))
}

function validRunMetadata(run: Partial<GhostRun>): boolean {
  if (!isCarId(run.car) || (run.appearance !== undefined && !decodeGhostAppearance(run.appearance, run.car))) return false
  if (run.conditions !== undefined && !decodeGhostRaceConditions(run.conditions)) return false
  if (run.playerTuning !== undefined) {
    try { createPlayerTuning(run.playerTuning) }
    catch { return false } // Do not reinterpret malformed tuning as factory physics.
  }
  return true
}

function validRun(value: unknown): value is GhostRun {
  if (!value || typeof value !== 'object') return false
  const run = value as Partial<GhostRun>
  const duration = run.time
  if (!validRunMetadata(run) || typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) return false
  return (
    Array.isArray(run.frames) && run.frames.length >= 2 &&
    run.frames.length <= MAX_GHOST_FRAMES &&
    run.frames[0]?.t === 0 && run.frames.at(-1)?.t === run.time &&
    validSplits(run.splits, duration) &&
    run.frames.every((frame, index, frames) =>
      frame && [frame.t, frame.x, frame.y, frame.angle, frame.z].every(Number.isFinite) &&
      frame.t >= 0 && frame.t <= duration &&
      (index === 0 || frame.t > frames[index - 1].t) &&
      (frame.cut === undefined || typeof frame.cut === 'boolean') &&
      (frame.structureRunId === null || typeof frame.structureRunId === 'string'))
  )
}

function validCloudGhostKey(key: string, run: GhostRun): boolean {
  if (key.length > 512) return false
  const [lapsText, car, direction, ...prefix] = key.split('|').reverse()
  const laps = Number(lapsText)
  return prefix.length > 0 && (direction === 'forward' || direction === 'reverse') &&
    car === run.car && isRaceLapCount(laps) && String(laps) === lapsText
}

function mergeGhostBanks(current: Record<string, unknown>, legacy: Record<string, unknown>): Record<string, GhostRun> {
  const merged = new Map<string, GhostRun>()
  for (const [key, run] of Object.entries(legacy)) {
    // Remove only the terminal Arcade ruleset component. Track IDs, revision,
    // direction and point-to-point prefix must be preserved verbatim.
    if (!validRun(run) || !key.endsWith('|arcade')) continue
    const newKey = key.slice(0, -'|arcade'.length)
    const [lapsText, car, direction] = newKey.split('|').reverse()
    const laps = Number(lapsText)
    if (car !== run.car || !Number.isSafeInteger(laps) || laps < 1 ||
        String(laps) !== lapsText || (direction !== 'forward' && direction !== 'reverse')) continue
    merged.set(newKey, run)
  }
  for (const [key, run] of Object.entries(current)) {
    if (!validRun(run)) continue
    const previous = merged.get(key)
    if (!previous || run.time <= previous.time) {
      merged.delete(key)
      merged.set(key, run)
    }
  }
  return Object.fromEntries(merged)
}

/** Best ghost for each exact car, track revision, direction and laps. */
export class BrowserGhostRepository implements GhostStore {
  private revision = 0

  syncRevision(): number { return this.revision }
  private cache: {
    readonly source: string | null
    readonly legacySource?: string | null
    readonly runs: Record<string, GhostRun>
    readonly migrationPending: boolean
    readonly legacyDependent: boolean
  } | undefined

  constructor(private readonly storage: KeyValueStore) {}

  private write(runs: Record<string, GhostRun>): boolean {
    const serialized = JSON.stringify({ version: 2, runs })
    if (!this.storage.set(STORAGE_KEY, serialized)) return false
    // A normal write invalidates the prior snapshot; the next read validates
    // the exact durable value without copying the whole bank here.
    this.cache = undefined
    this.revision++
    return true
  }

  private all(): { runs: Record<string, GhostRun>; migrationPending: boolean } {
    const source = this.storage.get(STORAGE_KEY)
    const cached = this.cachedBank(source)
    if (cached) return cached

    const current = this.readBankValue(source)
    if (current.version === 2 && current.runs && typeof current.runs === 'object' &&
        !Array.isArray(current.runs)) {
      const runs = Object.fromEntries(Object.entries(current.runs).filter(([, run]) => validRun(run)))
      this.cache = { source, runs, migrationPending: false, legacyDependent: false }
      return { runs, migrationPending: false }
    }

    const legacySource = this.storage.get(LEGACY_STORAGE_KEY)
    const legacy = this.readBankValue(legacySource)
    const runs = mergeGhostBanks(current, legacy)
    // Preserve the complete migrated bank; do not evict ghosts to force
    // migration into a full storage quota. The original bank stays intact.
    const shouldPersistMigration = Object.keys(legacy).length > 0
    const serialized = shouldPersistMigration ? JSON.stringify({ version: 2, runs }) : null
    const migrationPending = serialized !== null && !this.storage.set(STORAGE_KEY, serialized)
    if (migrationPending) console.warn('Track Forge: ghost migration not yet persisted.')
    if (serialized !== null && !migrationPending) this.revision++
    const cacheSource = serialized !== null && !migrationPending ? serialized : source
    this.cache = {
      source: cacheSource,
      ...(legacySource === null ? { legacySource: null } : { legacySource }),
      runs,
      migrationPending,
      legacyDependent: true,
    }
    return { runs, migrationPending }
  }

  private cachedBank(source: string | null): { runs: Record<string, GhostRun>; migrationPending: boolean } | undefined {
    const cache = this.cache
    if (cache && source === cache.source) {
      const legacySource = cache.legacyDependent ? this.storage.get(LEGACY_STORAGE_KEY) : undefined
      if (!cache.migrationPending && (!cache.legacyDependent || legacySource === cache.legacySource)) {
        return { runs: cache.runs, migrationPending: false }
      }
      if (cache.migrationPending && legacySource === cache.legacySource) {
        const serialized = JSON.stringify({ version: 2, runs: cache.runs })
        if (this.storage.set(STORAGE_KEY, serialized)) {
          this.revision++
          this.cache = { source: serialized, runs: cache.runs, migrationPending: false, legacyDependent: false }
          return { runs: cache.runs, migrationPending: false }
        }
        return { runs: cache.runs, migrationPending: true }
      }
    }

    return undefined
  }

  private readBankValue(source: string | null): Record<string, unknown> {
    try {
      const parsed: unknown = JSON.parse(source ?? '{}')
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed as Record<string, unknown> : {}
    } catch { return {} }
  }

  cloudRuns(): Readonly<Record<string, GhostRun>> {
    return Object.fromEntries(Object.entries(this.all().runs).map(([key, run]) => [key, cloneGhostRun(run)]))
  }

  /** Read one reconciliation key without cloning every replay in the bank. */
  cloudRun(key: string): GhostRun | null {
    const run = this.all().runs[key]
    return run ? cloneGhostRun(run) : null
  }

  mergeCloudRun(key: string, value: unknown): boolean {
    if (!validRun(value) || !validCloudGhostKey(key, value)) throw new Error('Invalid cloud ghost.')
    const { runs } = this.all()
    if (runs[key] && runs[key].time <= value.time) return true
    return this.write({ ...runs, [key]: value })
  }

  /** Re-key compatible personal runs atomically; never evict unrelated records. */
  consolidateTrack(from: Track, to: Track): boolean {
    if (from.id === to.id) return true
    const all = this.all()
    if (all.migrationPending) return false
    const runs = { ...all.runs }
    for (const car of CAR_IDS) {
      for (const laps of RACE_LAP_COUNTS) {
        const setup = { car, laps }
        const source = ghostRaceKey(from, setup)
        const target = ghostRaceKey(to, setup)
        const run = runs[source]
        if (!run) continue
        if (!runs[target] || run.time < runs[target].time) runs[target] = run
        delete runs[source]
      }
    }
    return this.write(runs)
  }

  availableSetups(track: Track): readonly GhostSetup[] {
    // Validate/read the bank once, not once for each button in the menu.
    const { runs } = this.all()
    const laps = normalizeRouteKind(track.routeKind) === 'point-to-point' ? [1] : RACE_LAP_COUNTS
    return CAR_IDS.flatMap(car => laps.flatMap(laps => {
      const run = runs[ghostRaceKey(track, { car, laps })]
      return run?.car === car ? [{ car, laps }] : []
    }))
  }

  availability(track: Track, setup: GhostSetup): GhostAvailability {
    const key = ghostRaceKey(track, setup)
    const suffix = `|${setup.car}|${setup.laps}`
    const prefix = `${key.slice(0, -suffix.length)}|`
    let best: { setup: GhostSetup; differences: number; time: number } | undefined
    for (const [candidateKey, run] of Object.entries(this.all().runs)) {
      if (!candidateKey.startsWith(prefix)) continue
      const parts = candidateKey.slice(prefix.length).split('|')
      const [car, lapsText] = parts
      const laps = Number(lapsText)
      if (parts.length !== 2 || !['blue', 'red', 'green', 'yellow'].includes(car ?? '') ||
          car !== run.car || !Number.isSafeInteger(laps) || laps < 1 || String(laps) !== lapsText) continue
      const candidate: GhostSetup = { car: run.car, laps }
      const differences = Number(candidate.car !== setup.car) + Number(laps !== setup.laps)
      if (differences === 0) return { kind: 'exact', time: run.time }
      if (!best || differences < best.differences || (differences === best.differences && run.time < best.time)) {
        best = { setup: candidate, differences, time: run.time }
      }
    }
    return best ? { kind: 'different-setup', setup: best.setup } : { kind: 'none' }
  }

  load(track: Track, setup: GhostSetup): GhostRun | null {
    const run = this.all().runs[ghostRaceKey(track, setup)]
    return run ? cloneGhostRun(run) : null
  }

  record(track: Track, setup: GhostSetup, time: number, frames: readonly GhostFrame[], splits?: readonly number[]): boolean {
    const run = { car: setup.car, time, frames, ...(splits ? { splits } : {}),
      ...(setup.conditions ? { conditions: setup.conditions } : {}),
      ...(setup.appearance ? { appearance: setup.appearance } : {}),
      ...(setup.playerTuning ? { playerTuning: setup.playerTuning } : {}) }
    if (!validRun(run)) return false
    const { runs, migrationPending } = this.all()
    const all = { ...runs }
    const previousCount = Object.keys(all).length
    const key = ghostRaceKey(track, setup)
    if (all[key] && all[key].time <= time) return false
    delete all[key]
    all[key] = run
    // During migration never trade an existing ghost for a successful write.
    if (migrationPending) return this.write(all)
    const recent = Object.entries(all).slice(-Math.max(MAX_RUNS, previousCount))
    // Keep the new best, evicting older combinations if this device is full.
    while (recent.length > 0) {
      try {
        if (this.write(Object.fromEntries(recent))) return true
      } catch { /* Retry a smaller replay bank. */ }
      recent.shift()
    }
    return false
  }
}
