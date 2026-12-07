import { parseSharedTrackImport } from '@/application/library/trackImport'
import { roadControlLength } from '@/domain/track/roadLength'
import { buildRoadPath, type RoadPath } from '@/domain/track/pathBuilder'
import { EDITOR_LIMITS } from '@/domain/editor/editorGeometry'
import type { RouteKind } from '@/domain/model'
import { MAX_TRACK_EXPORT_CHARS } from '@/domain/track/trackCodec'

interface CompiledReplayTrack {
  readonly path: RoadPath
  readonly routeKind: RouteKind
  readonly reversed: boolean
  readonly startRatio: number | undefined
  readonly recoveryCheckpoints: readonly number[] | undefined
}
type CompiledResult = { readonly ok: true; readonly geometry: CompiledReplayTrack } |
  { readonly ok: false; readonly reason: string }

const MAX_ENTRIES = 2
const MAX_RETAINED_CHARS = MAX_TRACK_EXPORT_CHARS

/** Bounded per-bundle (and per-worker) LRU. The exact export bytes represented
 * by the string are the key, never a client track ID. The API independently
 * authenticates the session and checks its revision/physics digest on every
 * request before invoking the bundle. Only static validated geometry is kept. */
export class CompiledReplayTracks {
  private readonly entries = new Map<string, CompiledReplayTrack>()
  private retainedChars = 0

  async get(content: string, laps: number): Promise<CompiledResult> {
    const cached = this.entries.get(content)
    if (cached) {
      if (cached.routeKind === 'point-to-point' && laps !== 1) return { ok: false, reason: 'Stage requires one run.' }
      this.entries.delete(content)
      this.entries.set(content, cached)
      return { ok: true, geometry: cached }
    }
    const result = await compileTrack(content, laps)
    if (result.ok && content.length <= MAX_RETAINED_CHARS) this.remember(content, result.geometry)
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

async function compileTrack(content: string, laps: number): Promise<CompiledResult> {
  const parsed = await parseSharedTrackImport(content)
  if (!parsed.ok) return { ok: false, reason: parsed.message }
  const track = parsed.track
  if (track.points.length < EDITOR_LIMITS.minimumPoints || roadControlLength(track) > 20_000 ||
      track.terrain.cells.length > 2_000) return { ok: false, reason: 'Track exceeds verifier preview limits.' }
  const routeKind = track.routeKind ?? 'circuit'
  const reversed = routeKind === 'circuit' && Boolean(track.start?.reversed)
  if (routeKind === 'point-to-point' && laps !== 1) return { ok: false, reason: 'Stage requires one run.' }
  const path = buildRoadPath(track.points, track.terrain, 100_000, routeKind)
  if (!Number.isFinite(path.totalLength) || path.totalLength < EDITOR_LIMITS.minimumTrackLength ||
      path.totalLength > 20_000 || (routeKind === 'circuit' && !path.closed) ||
      (reversed && path.roadSurface.jumpLips.length)) return { ok: false, reason: 'Unsupported race route.' }
  return { ok: true, geometry: { path, routeKind, reversed, startRatio: track.start?.ratio,
    recoveryCheckpoints: track.recoveryCheckpoints } }
}
