import { unpackStoredCourse } from '@/domain/track/splitStorage'
import { attachRoadSplits, roadSplitValidationMessage } from '@/domain/track/roadSplits'
import { decodeReplayTrackExport, MAX_CROSSING_PAIR_CHECKS, parseReplayTrackImport } from '@/application/library/trackImport'
import { roadControlLength, totalRoadPathLength } from '@/domain/track/roadLength'
import { buildRoadPath, type RoadPath } from '@/domain/track/pathBuilder'
import { jumpValidationMessage } from '@/domain/track/jumpValidation'
import { EDITOR_LIMITS } from '@/domain/editor/editorGeometry'
import type { RouteKind, Track } from '@/domain/model'
import { MAX_TRACK_EXPORT_CHARS, TRACK_EXPORT_FORMAT, trackExportFormatVersion } from '@/domain/track/trackCodec'
import { isRemoteCupCourseId } from '@/domain/race/remoteCupCourse'
import { CUP_REPLAY_TRACK_LIMITS } from '@/domain/race/replayContract'

interface CompiledReplayTrack {
  readonly path: RoadPath
  readonly routeKind: RouteKind
  readonly reversed: boolean
  readonly startRatio: number | undefined
  readonly recoveryCheckpoints: readonly number[] | undefined
}
type CompiledResult = { readonly ok: true; readonly geometry: CompiledReplayTrack } |
  { readonly ok: false; readonly reason: string }

type ReplayTrackProfile = 'ranked' | 'cup'

// Only server-bound Cup sessions use the expanded, still bounded envelope.
const TRACK_LIMITS = {
  ranked: { length: 20_000, cells: 2_000 },
  cup: CUP_REPLAY_TRACK_LIMITS,
} as const
const MAX_ENTRIES = 2
const MAX_RETAINED_CHARS = MAX_TRACK_EXPORT_CHARS

/** Bounded per-bundle (and per-worker) LRU. The exact export bytes represented
 * by the string are the key, never a client track ID. The API independently
 * authenticates the session and checks its revision/physics digest on every
 * request before invoking the bundle. Only static validated geometry is kept. */
export class CompiledReplayTracks {
  private readonly entries = new Map<string, CompiledReplayTrack>()
  private retainedChars = 0

  async get(content: string, laps: number, profile: ReplayTrackProfile = 'ranked'): Promise<CompiledResult> {
    // Profile separation prevents a warm Cup entry bypassing ranked limits.
    const key = `${profile}:${content}`
    const cached = this.entries.get(key)
    if (cached) {
      if (cached.routeKind === 'point-to-point' && laps !== 1) return { ok: false, reason: 'Stage requires one run.' }
      this.entries.delete(key)
      this.entries.set(key, cached)
      return { ok: true, geometry: cached }
    }
    const result = await compileTrack(content, laps, profile)
    if (result.ok && key.length <= MAX_RETAINED_CHARS) this.remember(key, result.geometry)
    return result
  }

  private remember(content: string, geometry: CompiledReplayTrack): void {
    // Concurrent direct callers may have compiled the same key independently.
    if (this.entries.delete(content)) this.retainedChars -= content.length
    while (this.entries.size >= MAX_ENTRIES || this.retainedChars + content.length > MAX_RETAINED_CHARS) {
      const oldest = this.entries.keys().next()
      if (oldest.done) break
      this.entries.delete(oldest.value)
      this.retainedChars -= oldest.value.length
    }
    this.entries.set(content, geometry)
    this.retainedChars += content.length
  }
}

/** Published Cup storage contains the frozen Track payload, not a signed
 * export envelope. Reuse the strict shared payload decoder; the caller has
 * already bound the exact frozen bytes to the trusted session digest. */
export function parseFrozenCup(content: string): ReturnType<typeof decodeReplayTrackExport> {
  const invalid = { ok: false as const, message: 'Invalid frozen Cup course.' }
  if (content.length > MAX_TRACK_EXPORT_CHARS) return invalid
  let input: unknown
  try { input = unpackStoredCourse(JSON.parse(content)) } catch { return invalid }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid
  const track = input as Record<string, unknown>
  if (!isRemoteCupCourseId(track.id) || track.origin !== 'seeded') return invalid
  return decodeReplayTrackExport({ format: TRACK_EXPORT_FORMAT, formatVersion: trackExportFormatVersion(track), track })
}

async function compileTrack(content: string, laps: number, profile: ReplayTrackProfile): Promise<CompiledResult> {
  const limits = TRACK_LIMITS[profile]
  const parsed = profile === 'cup' ? parseFrozenCup(content) : await parseReplayTrackImport(content)
  if (!parsed.ok) return { ok: false, reason: parsed.message }
  const track = parsed.track
  if (track.points.length < EDITOR_LIMITS.minimumPoints || roadControlLength(track) > limits.length ||
      track.terrain.cells.length > limits.cells) return { ok: false, reason: 'Track exceeds verifier preview limits.' }
  const routeKind = track.routeKind ?? 'circuit'
  const reversed = routeKind === 'circuit' && Boolean(track.start?.reversed)
  if (routeKind === 'point-to-point' && laps !== 1) return { ok: false, reason: 'Stage requires one run.' }
  return compileRoute(track, routeKind, reversed, limits.length)
}

function compileRoute(track: Track, routeKind: RouteKind, reversed: boolean, maximumLength: number): CompiledResult {
  const path = attachRoadSplits(buildRoadPath(track.points, track.terrain, MAX_CROSSING_PAIR_CHECKS, routeKind, reversed), track.splits)
  const splitError = roadSplitValidationMessage(track, path)
  if (splitError) return { ok: false, reason: splitError }
  const workLength = totalRoadPathLength(path)
  if (!Number.isFinite(path.totalLength) || path.totalLength < EDITOR_LIMITS.minimumTrackLength ||
      workLength > maximumLength || (routeKind === 'circuit' && !path.closed)) {
    return { ok: false, reason: 'Unsupported race route.' }
  }
  const jumpError = reversed ? jumpValidationMessage(track, path) : undefined
  if (jumpError) return { ok: false, reason: jumpError }
  return { ok: true, geometry: { path, routeKind, reversed, startRatio: track.start?.ratio,
    recoveryCheckpoints: track.recoveryCheckpoints } }
}
