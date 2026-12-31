import { trackFromDriftLayout } from '@/domain/track/driftTrack'
import type { Layout } from '@/domain/race/driftLayouts'
import type { SavedPlayground } from '@/application/ports/playgroundStore'
import type { PlaygroundLevel, PlaygroundRules } from '@/domain/playground/model'
import { initialObjectives } from '@/domain/editor/arcadeObjectives'
import { arcadeCopy, arcadeEditor, arcadeLayout, saveArcadeDraft, type ArcadeStorage } from './arcadeDraft'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { EditorSession } from '@/application/editor/editorSession'
import { requiresEditorExitConfirmation } from '@/application/editor/editorExitPolicy'
import { clearSceneryCopy } from '@/application/editor/editorUiReducer'
import type { TrackLibraryService, TrackMutationResult } from '@/application/library/trackLibraryService'
import type { Persistence, TrackStore } from '@/application/ports/storage'
import { copyTrackRoute, createEditorState } from '@/domain/editor/editorState'
import type { RouteKind, Track, TrackId } from '@/domain/model'
import { normalizeTrackTagSelection } from '@/domain/track/trackDiscovery'

interface EditorExitDependencies extends ArcadeStorage {
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly dispatch: (command: AppCommand) => void
  readonly editorSession: Pick<EditorSession, 'isDirty' | 'save' | 'discardPendingSave'>
  readonly library: Pick<TrackLibraryService, 'select' | 'saveAs' | 'createDraft' | 'renameDraft'>
  readonly trackStore: Pick<TrackStore, 'find' | 'failureReason' | 'isLegacyDrift'>
  readonly librarySnapshot: () => Pick<AppSnapshot, 'tracks' | 'scoresByTrack'>
  readonly now: () => number
  readonly creator: () => { readonly id: string; readonly name: string } | undefined
  readonly applyTrackMutation: (result: TrackMutationResult) => void
  readonly persist: <T>(result: Persistence<T>, complete: (result: T) => void) => void
}

/** Owns pending editor navigation and the save/discard/cancel transaction. */
export class EditorExitFlow {
  private pendingEditorExit: AppCommand | null = null
  private arcadeSave: SavedPlayground | undefined
  private newDraftId: TrackId | undefined

  constructor(private readonly dependencies: EditorExitDependencies) {}

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  private update(state: AppSnapshot): void { this.dependencies.update(state) }

  openArcade(game: PlaygroundRules['kind'], saved?: SavedPlayground): void {
    if (!this.state.playgroundAuthor) return
    const created = this.dependencies.library.createDraft(undefined, 'point-to-point')
    if (!created.ok) {
      this.update({ ...this.state, notice: created.message })
      return
    }
    const track = saved ? arcadeLayout(saved.level.track, created.track, saved.name) : created.track
    this.arcadeSave = saved ? { ...saved, level: { ...saved.level, track } } : undefined
    this.newDraftId = saved ? undefined : track.id
    this.dependencies.editorSession.discardPendingSave()
    const state = { ...this.state, ...this.dependencies.librarySnapshot() }
    this.update(arcadeEditor(state, track, saved?.level.rules ?? initialObjectives(game)))
  }

  private persistArcade(level: PlaygroundLevel, copy: boolean): void {
    if (!this.state.playgroundAuthor) {
      this.update({ ...this.state, notice: 'Sign in as admin to save this track.' })
      return
    }
    const previous = copy ? undefined : this.arcadeSave
    const pending = saveArcadeDraft(this.dependencies, this.state, level, previous)
    this.dependencies.persist(pending, result => {
      if (!result.saved) {
        this.update({ ...this.state, notice: result.error })
        return
      }
      const { saved, notice } = result
      this.arcadeSave = saved
      this.newDraftId = undefined
      const currentTrack = { ...level.track, name: saved.name }
      const state = copy ? arcadeEditor({ ...this.state, ...this.dependencies.librarySnapshot() }, currentTrack, level.rules) : this.state
      this.update({ ...state, currentTrack, overlay: { type: 'none' }, notice })
      if (this.pendingEditorExit) this.finish()
    })
  }

  saveArcade(name?: string): boolean {
    const { currentTrack, editor } = this.state
    if (!editor.objectives || !currentTrack) return false
    const track = name === undefined ? currentTrack : { ...currentTrack, name }
    this.persistArcade({ track, rules: editor.objectives }, false)
    return true
  }

  startDraft(routeKind?: RouteKind, layout?: Layout): void {
    const result = this.dependencies.library.createDraft(this.dependencies.creator(), routeKind)
    if (!result.ok) {
      this.update({ ...this.state, notice: result.message })
      return
    }
    this.newDraftId = result.track.id
    if (!layout) {
      this.dependencies.applyTrackMutation(result)
      return
    }
    const { id, createdAt, updatedAt, name } = result.track
    const course = trackFromDriftLayout(layout, name)
    const track: Track = { ...result.track, ...course, id, createdAt, updatedAt, origin: 'local', raceRevision: updatedAt }
    this.dependencies.applyTrackMutation({ ok: true, track })
  }

  openFirstSave(): boolean {
    if (this.state.mode !== 'editor' || !this.newDraftId || this.state.currentTrack?.id !== this.newDraftId) return false
    const overlay = this.state.overlay
    const returnTo = overlay.type === 'editor-exit' || overlay.type === 'editor-menu' ? overlay : { type: 'none' as const }
    this.update({ ...this.state, overlay: { type: 'track-name', purpose: 'first-save', returnTo }, notice: null })
    return true
  }

  saveNew(name: string, values: unknown): void {
    const { overlay, currentTrack } = this.state
    if (overlay.type !== 'track-name' || overlay.purpose !== 'first-save' || !currentTrack || currentTrack.id !== this.newDraftId) return
    if (this.saveArcade(name)) return
    const renamed = this.dependencies.library.renameDraft(currentTrack, name)
    if (!renamed.ok) {
      this.update({ ...this.state, notice: renamed.message })
      return
    }
    const tags = normalizeTrackTagSelection(values)
    if (!tags) {
      this.update({ ...this.state, notice: 'Choose up to three supported tags.' })
      return
    }
    if (this.dependencies.trackStore.find(currentTrack.id)) {
      this.update({ ...this.state, notice: 'This track ID already exists. Choose Save As to keep your draft.' })
      return
    }
    const track = { ...renamed.track, tags }
    this.dependencies.persist(this.dependencies.editorSession.save(track), saved => {
      if (!saved) {
        this.update({ ...this.state, notice: 'Track could not be saved. Your draft is still open.' })
        return
      }
      this.newDraftId = undefined
      this.update({ ...this.state, ...this.dependencies.librarySnapshot(), currentTrack: track, overlay: { type: 'none' }, notice: 'Track saved.' })
      if (overlay.returnTo.type === 'editor-exit') this.finish()
    })
  }

  intercept(command: AppCommand): boolean {
    if (!this.shouldConfirmEditorExit(command)) return false
    this.pendingEditorExit = command
    this.update({ ...this.state, overlay: { type: 'editor-exit' }, notice: null })
    return true
  }

  isDirty(): boolean {
    const track = this.state.currentTrack
    const rules = this.state.editor.objectives
    if (rules) {
      const saved = this.arcadeSave?.level
      return !saved || JSON.stringify(rules) !== JSON.stringify(saved.rules) || this.dependencies.editorSession.isDirty(track, saved.track)
    }
    return !!track && this.dependencies.editorSession.isDirty(track, this.dependencies.trackStore.find(track.id))
  }

  private shouldConfirmEditorExit(command: AppCommand): boolean {
    return this.state.mode === 'editor' &&
      requiresEditorExitConfirmation(command) &&
      // Compare potentially large drafts only when an exit is requested.
      this.isDirty()
  }

  resolve(choice: 'save' | 'save-as' | 'discard' | 'cancel'): void {
    if (this.state.overlay.type !== 'editor-exit') return
    if (choice === 'cancel') {
      this.pendingEditorExit = null
      this.update({ ...this.state, overlay: { type: 'none' }, notice: null })
      return
    }
    if (choice === 'save-as') {
      this.update({
        ...this.state,
        overlay: { type: 'track-name', purpose: 'save-as', returnTo: { type: 'editor-exit' } },
        notice: null,
      })
      return
    }
    if (choice === 'save') {
      this.saveBeforeExit()
      return
    }
    this.discardBeforeExit()
    this.finish()
  }

  trackForSave(): Track | null {
    const track = this.state.currentTrack
    if (!track?.drift || !this.dependencies.trackStore.isLegacyDrift?.(track.id)) return track
    const creator = this.dependencies.creator()
    const now = this.dependencies.now()
    return { ...track, createdAt: now, updatedAt: now, ...(creator ? { creator } : {}) }
  }

  private saveBeforeExit(): void {
    if (this.openFirstSave() || this.saveArcade()) return
    const currentTrack = this.trackForSave()
    this.dependencies.persist(this.dependencies.editorSession.save(currentTrack), saved => {
      if (!saved) {
        const conflict = this.dependencies.trackStore.failureReason?.() === 'track_conflict'
        this.update({ ...this.state, notice: conflict
          ? 'This track changed in another window. Your draft is still open; choose Save As to keep it.'
          : 'Save unavailable.' })
        return
      }
      this.update({ ...this.state, ...this.dependencies.librarySnapshot(), currentTrack, overlay: { type: 'none' }, notice: null })
      this.finish()
    })
  }

  private discardBeforeExit(): void {
    if (this.state.editor.objectives && this.arcadeSave) {
      const { track, rules } = this.arcadeSave.level
      this.update(arcadeEditor(this.state, track, rules))
      return
    }
    const trackId = this.state.currentTrack?.id
    const saved = trackId ? this.dependencies.library.select(trackId) : undefined
    // Allow navigation even when the draft's saved baseline was deleted.
    this.newDraftId = undefined
    this.dependencies.editorSession.discardPendingSave()
    this.update({
      ...this.state,
      ...this.dependencies.librarySnapshot(),
      currentTrack: saved ?? null,
      editorUi: clearSceneryCopy(this.state.editorUi),
      editor: saved
        ? createEditorState(saved.points, saved.trees, saved.start, saved.terrain, saved)
        : createEditorState([], []),
      overlay: { type: 'none' },
      notice: null,
    })
  }

  private finish(): void {
    const destination = this.pendingEditorExit
    this.pendingEditorExit = null
    if (destination) this.dependencies.dispatch(destination)
  }

  private saveArcadeCopy(source: Track, name: string, game: PlaygroundRules['kind']): void {
    const result = this.dependencies.library.createDraft()
    if (!result.ok) {
      this.update({ ...this.state, notice: result.message })
      return
    }
    this.persistArcade(arcadeCopy(source, this.state.editor.objectives, result.track, name, game), true)
  }

  saveAs(name: string, game?: PlaygroundRules['kind'], routeKind?: RouteKind): void {
    if (this.state.mode !== 'editor' || this.state.overlay.type !== 'track-name' ||
        this.state.overlay.purpose !== 'save-as' || !this.state.currentTrack) return
    const source = copyTrackRoute(this.state.editor, this.state.currentTrack, game ? 'point-to-point' : routeKind)
    if ('code' in source) {
      this.update({ ...this.state, notice: source.message })
      return
    }
    if (game && source.drift) return
    if (game) {
      this.saveArcadeCopy(source, name, game)
      return
    }
    this.dependencies.persist(this.dependencies.library.saveAs(source, name, this.dependencies.creator()), result => {
      if (!result.ok) {
        this.update({ ...this.state, notice: result.message })
        return
      }
      this.newDraftId = undefined
      this.dependencies.applyTrackMutation(result)
      this.finish()
    })
  }
}
