import { mapPersistence, type Persistence, type TrackStore } from '@/application/ports/storage'
import { applyEditorCommand, type EditorCommand, type EditorState } from '@/domain/editor/editorState'
import type { Track, TrackId, Vector2 } from '@/domain/model'
import { nonEmptyEnvironmentAppearance } from '@/domain/track/environmentAppearance'
import { trackFileContent } from '@/domain/track/trackFile'
import { LEGACY_ZONE_CELLS } from '@/domain/track/sceneryZones'
import { decodeTrack, MAX_TRACK_EXPORT_CHARS } from '@/domain/track/trackCodec'
import { isSharedTrack, SHARED_TRACK_READ_ONLY_MESSAGE } from '@/domain/track/trackAccess'

type EditorEdit =
  | { readonly rejection: string }
  | { readonly editor: EditorState; readonly track?: Track }

type EditableContent = Pick<EditorState,
  'points' | 'trees' | 'start' | 'terrain' | 'routeKind' | 'recoveryCheckpoints' |
  'autoCheckpoints' | 'environmentId' | 'scenery' | 'splits' | 'texturePaint' | 'sceneryZones' | 'cityscapeAppearance' | 'kidsRoomAppearance'>

// Undo and redo restore full snapshots. Ignore only cosmetic paint, including
// on those paths, without relying on which editor command produced the points.
function roadChanged(before: Track['points'], after: Track['points']): boolean {
  if (before === after) return false
  if (before.length !== after.length) return true
  return after.some((point, index) => {
    const prior = before[index]
    if (point === prior) return false
    return !prior || point.x !== prior.x || point.y !== prior.y ||
      point.surface !== prior.surface || point.structure !== prior.structure ||
      point.curve !== prior.curve || point.tension !== prior.tension || point.id !== prior.id
  })
}

// Match the race identity through edits and snapshot restoration. Artwork
// changes still mark the draft dirty, but leave the creator replay valid.
type Placement = Vector2 & { readonly kind?: string }

function placementsChanged(before: readonly Placement[], after: readonly Placement[]): boolean {
  if (before === after) return false
  return before.length !== after.length || after.some((item, index) => {
    const prior = before[index]
    return !prior || item.x !== prior.x || item.y !== prior.y || item.kind !== prior.kind
  })
}

function raceGeometryChanged(previous: EditableContent, editor: EditableContent): boolean {
  return editor.splits !== previous.splits || roadChanged(previous.points, editor.points) ||
    placementsChanged(previous.trees, editor.trees) || editor.start !== previous.start ||
    editor.terrain !== previous.terrain || editor.routeKind !== previous.routeKind ||
    editor.recoveryCheckpoints !== previous.recoveryCheckpoints ||
    editor.autoCheckpoints !== previous.autoCheckpoints
}

function cosmeticPaintChanged(previous: EditableContent, editor: EditableContent): boolean {
  return editor.texturePaint !== previous.texturePaint || editor.sceneryZones !== previous.sceneryZones ||
    editor.cityscapeAppearance !== previous.cityscapeAppearance || editor.kidsRoomAppearance !== previous.kidsRoomAppearance
}

function editorContentChanges(previous: EditableContent, editor: EditableContent) {
  const environmentChanged = editor.environmentId !== previous.environmentId
  const sceneryChanged = environmentChanged || editor.scenery !== previous.scenery || editor.trees !== previous.trees
  const raceChanged = raceGeometryChanged(previous, editor) || (editor.recoveryCheckpoints.length > 0 &&
    (environmentChanged || placementsChanged(previous.scenery, editor.scenery)))
  return { contentChanged: raceChanged || sceneryChanged || editor.points !== previous.points ||
    cosmeticPaintChanged(previous, editor), raceChanged }
}

function projectEditableTrack(
  track: Track, editor: EditorState, update: { readonly raceChanged: boolean; readonly raceRevision: number; readonly updatedAt: number },
): Track {
  const base = { ...track }
  if (update.raceChanged) delete base.creatorChallenge
  if (editor.splits.length === 0) delete base.splits
  if (editor.texturePaint.length === 0) delete base.texturePaint
  if (editor.sceneryZones.length === 0) delete base.sceneryZones
  delete base.cityscapeAppearance
  delete base.kidsRoomAppearance
  const cityscapeAppearance = nonEmptyEnvironmentAppearance(editor.cityscapeAppearance)
  const kidsRoomAppearance = nonEmptyEnvironmentAppearance(editor.kidsRoomAppearance)
  return {
    ...base,
    ...(editor.splits.length > 0 ? { splits: editor.splits } : {}),
    points: editor.points,
    trees: editor.trees,
    start: editor.start ?? { ratio: 0, reversed: false },
    terrain: editor.terrain,
    ...(editor.texturePaint.length > 0 ? { texturePaint: editor.texturePaint } : {}),
    ...(editor.sceneryZones.length > 0 ? { sceneryZones: editor.sceneryZones } : {}),
    ...(cityscapeAppearance ? { cityscapeAppearance } : {}),
    ...(kidsRoomAppearance ? { kidsRoomAppearance } : {}),
    routeKind: editor.routeKind,
    recoveryCheckpoints: editor.recoveryCheckpoints,
    autoCheckpoints: editor.autoCheckpoints,
    environmentId: editor.environmentId,
    scenery: editor.scenery,
    raceRevision: update.raceRevision,
    updatedAt: update.updatedAt,
  }
}

function hasLargeLayer(track: Track): boolean {
  return (track.sceneryZones?.length ?? 0) > LEGACY_ZONE_CELLS ||
    (track.cityscapeAppearance?.sceneryZones?.length ?? 0) > LEGACY_ZONE_CELLS ||
    (track.kidsRoomAppearance?.sceneryZones?.length ?? 0) > LEGACY_ZONE_CELLS
}

// Only check completed paint/expand commands. Pointer moves never serialize a draft.
function exceedsFileBudget(before: Track, after: Track, command: EditorCommand): boolean {
  if (command.type !== 'set-scenery-zones' && command.type !== 'set-texture-paint' && command.type !== 'expand') return false
  if (!hasLargeLayer(before) && !hasLargeLayer(after)) return false
  const length = trackFileContent(after).length
  return length > MAX_TRACK_EXPORT_CHARS && length >= trackFileContent(before).length
}

export class EditorSession {
  private gestureRevision: {
    readonly trackId: TrackId
    readonly start: NonNullable<EditorState['gestureStart']>
    readonly revision: number
  } | null = null

  constructor(
    private readonly trackStore: Pick<TrackStore, 'save'> & Partial<Pick<TrackStore, 'find'>>,
    private readonly now: () => number,
    private readonly onSaved?: (track: Track, previous: Track | undefined) => void,
  ) {}

  apply(previous: EditorState, currentTrack: Track, command: EditorCommand): EditorEdit {
    if (isSharedTrack(currentTrack)) return { rejection: SHARED_TRACK_READ_ONLY_MESSAGE }
    const result = applyEditorCommand(previous, command)
    if (result.rejection) return { rejection: result.rejection.message }
    const editor = result.state
    if (editor === previous) return { editor }
    const previousRevision = currentTrack.raceRevision ?? currentTrack.updatedAt
    const restoredRevision = this.updateGestureRevision(previous, editor, currentTrack.id, previousRevision, command)
    const { contentChanged, raceChanged } = editorContentChanges(previous, editor)
    if (!contentChanged && (restoredRevision === undefined || previousRevision === restoredRevision)) {
      return { editor }
    }
    const now = this.now()
    const raceRevision = restoredRevision ?? (raceChanged ? Math.max(now, previousRevision + 1) : previousRevision)
    const track = projectEditableTrack(currentTrack, editor, { raceChanged, raceRevision, updatedAt: now })
    if (exceedsFileBudget(currentTrack, track, command)) {
      return { rejection: 'This edit would make the track file too large. Your previous paint is safe.' }
    }
    return { editor, track }
  }

  private updateGestureRevision(previous: EditorState, editor: EditorState, trackId: TrackId,
    revision: number, command: EditorCommand): number | undefined {
    if (!previous.gestureStart && editor.gestureStart) {
      this.gestureRevision = { trackId, start: editor.gestureStart, revision }
    }
    const saved = this.gestureRevision
    if (previous.gestureStart && !editor.gestureStart) this.gestureRevision = null
    if (command.type !== 'cancel-gesture' && command.type !== 'undo') return undefined
    if (!saved || saved.trackId !== trackId || saved.start !== previous.gestureStart) return undefined
    return editorContentChanges(saved.start, editor).raceChanged ? undefined : saved.revision
  }

  /** Only deliberate Save/Save As actions write an editor draft. */
  save(track: Track | null): Persistence<boolean> {
    if (!track || isSharedTrack(track)) return false
    const previous = this.onSaved ? this.trackStore.find?.(track.id) : undefined
    return mapPersistence(this.trackStore.save(track), saved => {
      if (saved) this.onSaved?.(track, previous)
      return saved
    })
  }

  /** Compare editable content, not timestamps: undo back to the saved state is clean. */
  isDirty(draft: Track | null, saved: Track | undefined): boolean {
    if (!draft) return false
    // A missing persisted baseline is an unsaved draft, not a clean editor.
    if (!saved) return true
    // The repository decodes/normalizes on every save (point metadata,
    // checkpoint ordering, scenery fields, etc). Compare canonical editable
    // content so the pending navigation cannot re-open the Save dialog.
    const content = (track: Track): string | undefined => {
      const normalized = decodeTrack(track, this.now())
      if (!normalized) return undefined
      return JSON.stringify({
        name: normalized.name,
        points: normalized.points,
        splits: normalized.splits ?? [],
        trees: normalized.trees,
        start: normalized.start,
        terrain: normalized.terrain,
        texturePaint: normalized.texturePaint,
        sceneryZones: normalized.sceneryZones,
        cityscapeAppearance: normalized.cityscapeAppearance,
        kidsRoomAppearance: normalized.kidsRoomAppearance,
        routeKind: normalized.routeKind,
        recoveryCheckpoints: normalized.recoveryCheckpoints ?? [],
        autoCheckpoints: normalized.autoCheckpoints ?? false,
        environmentId: normalized.environmentId,
        scenery: normalized.scenery,
      })
    }
    const draftContent = content(draft)
    return draftContent === undefined || draftContent !== content(saved)
  }

  discardPendingSave(): void {
    this.gestureRevision = null
  }

}
