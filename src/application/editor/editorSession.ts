import { mapPersistence, type Persistence, type TrackStore } from '@/application/ports/storage'
import { applyEditorCommand, type EditorCommand, type EditorState } from '@/domain/editor/editorState'
import { type Track, type TrackId } from '@/domain/model'
import { decodeTrack } from '@/domain/track/trackCodec'
import { isSharedTrack, SHARED_TRACK_READ_ONLY_MESSAGE } from '@/domain/track/trackAccess'

type EditorEdit =
  | { readonly rejection: string }
  | { readonly editor: EditorState; readonly track?: Track }

function matchesGestureContent(editor: EditorState, start: NonNullable<EditorState['gestureStart']>): boolean {
  return editor.points === start.points && editor.trees === start.trees &&
      editor.start === start.start && editor.terrain === start.terrain &&
      editor.routeKind === start.routeKind &&
      editor.recoveryCheckpoints === start.recoveryCheckpoints &&
      editor.autoCheckpoints === start.autoCheckpoints &&
      (!editor.recoveryCheckpoints.length || (editor.environmentId === start.environmentId &&
        editor.scenery === start.scenery))
}

function editorContentChanges(previous: EditorState, editor: EditorState) {
  const sceneryChanged = editor.environmentId !== previous.environmentId || editor.scenery !== previous.scenery
  const raceChanged = editor.points !== previous.points ||
    editor.trees !== previous.trees || editor.start !== previous.start ||
    editor.terrain !== previous.terrain || editor.routeKind !== previous.routeKind ||
    editor.recoveryCheckpoints !== previous.recoveryCheckpoints ||
    editor.autoCheckpoints !== previous.autoCheckpoints ||
    (editor.recoveryCheckpoints.length > 0 && sceneryChanged)
  return { sceneryChanged, raceChanged }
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
    if (!previous.gestureStart && editor.gestureStart) {
      this.gestureRevision = { trackId: currentTrack.id, start: editor.gestureStart, revision: previousRevision }
    }
    const savedGesture = this.gestureRevision
    const restoresGesture = (command.type === 'cancel-gesture' || command.type === 'undo') &&
      savedGesture?.trackId === currentTrack.id &&
      savedGesture.start === previous.gestureStart &&
      matchesGestureContent(editor, savedGesture.start)
    if (previous.gestureStart && !editor.gestureStart) this.gestureRevision = null
    const { sceneryChanged, raceChanged } = editorContentChanges(previous, editor)
    const contentChanged = raceChanged || sceneryChanged
    if (!contentChanged && !(restoresGesture && previousRevision !== savedGesture.revision)) {
      return { editor }
    }
    const now = this.now()
    const updatedTrackBase = { ...currentTrack }
    if (raceChanged) delete updatedTrackBase.creatorChallenge
    const updatedTrack = {
      ...updatedTrackBase,
      points: editor.points,
      trees: editor.trees,
      start: editor.start ?? { ratio: 0, reversed: false },
      terrain: editor.terrain,
      routeKind: editor.routeKind,
      recoveryCheckpoints: editor.recoveryCheckpoints,
      autoCheckpoints: editor.autoCheckpoints,
      environmentId: editor.environmentId,
      scenery: editor.scenery,
      raceRevision: restoresGesture ? savedGesture.revision : raceChanged ? Math.max(now, previousRevision + 1) : previousRevision,
      updatedAt: now,
    }
    return { editor, track: updatedTrack }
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
        trees: normalized.trees,
        start: normalized.start,
        terrain: normalized.terrain,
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
