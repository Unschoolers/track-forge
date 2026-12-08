import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { Persistence, TrackStore } from '@/application/ports/storage'
import type { TrackLibraryService, TrackMutationResult } from '@/application/library/trackLibraryService'
import type { QuestEvent } from '@/domain/progression/quests'
import type { Track } from '@/domain/model'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { EditorCommand } from '@/domain/editor/editorState'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { validateTrack } from '@/domain/track/trackValidation'
import { EditorSession } from './editorSession'
import { EditorExitFlow } from './editorExitFlow'
import { reduceEditorUi } from './editorUiReducer'
import { projectEditorCommand, projectSceneryRotation } from './editorCommandProjection'

interface EditorGameDependencies {
  readonly trackStore: TrackStore
  readonly geometry: TrackGeometryService
  readonly library: TrackLibraryService
  readonly hasCloud: boolean
  readonly now: () => number
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly publishPreview: (state: AppSnapshot) => void
  readonly dispatch: (command: AppCommand) => void
  readonly librarySnapshot: () => Pick<AppSnapshot, 'tracks' | 'scoresByTrack'>
  readonly creator: () => { readonly id: string; readonly name: string } | undefined
  readonly applyTrackMutation: (result: TrackMutationResult) => void
  readonly persist: <T>(result: Persistence<T>, complete: (value: T) => void) => void
  readonly recordQuestActivity: (event: QuestEvent) => void
}

/** Owns draft lifetime, editor commands, preview and save/exit orchestration. */
export class EditorGameCoordinator {
  private editorSessionInstance: EditorSession | undefined
  private editorExitFlowInstance: EditorExitFlow | undefined

  constructor(private readonly dependencies: EditorGameDependencies) {}

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  intercept(command: AppCommand): boolean {
    return this.state.mode === 'editor' && this.editorExitFlow.intercept(command)
  }

  isDirty(): boolean { return this.editorExitFlow.isDirty() }

  startDraft(): void { this.editorExitFlow.startDraft() }

  cancelExit(): void { this.editorExitFlow.resolve('cancel') }

  discardPendingSave(): void { this.editorSessionInstance?.discardPendingSave() }

  // Keep the lightweight snapshot available for existing consumers, but do not
  // instantiate editor services on Home, race, or unrelated navigation paths.
  private get editorSession(): EditorSession {
    this.editorSessionInstance ??= new EditorSession(this.dependencies.trackStore, this.dependencies.now, this.dependencies.hasCloud
      ? (track, previous) => {
        if (isSeededTrack(track) || isSharedTrack(track)) return
        const ready = (candidate: Track): boolean => {
          const { path } = this.dependencies.geometry.get(candidate)
          return validateTrack(candidate, path.totalLength, path).ready
        }
        if (ready(track) && (!previous || !ready(previous))) {
          this.dependencies.recordQuestActivity({ kind: 'build', trackId: track.id })
        }
      } : undefined)
    return this.editorSessionInstance
  }

  private get editorExitFlow(): EditorExitFlow {
    this.editorExitFlowInstance ??= new EditorExitFlow({
      snapshot: () => this.state,
      update: (state) => this.dependencies.update(state),
      dispatch: (command) => this.dependencies.dispatch(command),
      editorSession: this.editorSession,
      library: this.dependencies.library,
      trackStore: this.dependencies.trackStore,
      librarySnapshot: () => this.dependencies.librarySnapshot(),
      creator: () => this.dependencies.creator(),
      applyTrackMutation: (result) => this.dependencies.applyTrackMutation(result),
      persist: (result, complete) => this.dependencies.persist(result, complete),
    })
    return this.editorExitFlowInstance
  }

  dispatchEditorUi(command: AppCommand): boolean {
    switch (command.type) {
      case 'select-editor-scenery':
      case 'set-editor-scenery':
      case 'set-editor-tool':
      case 'select-editor-crossing':
      case 'select-editor-point':
      case 'set-editor-surface':
      case 'set-editor-structure':
      case 'set-editor-terrain-mode':
      case 'set-editor-terrain-radius':
      case 'toggle-editor-grid':
      case 'request-editor-camera':
        this.dependencies.update({
          ...this.state,
          editorUi: reduceEditorUi(this.state.editorUi, command, this.state.editor.environmentId),
        })
        break
      default:
        return false
    }
    return true
  }

  dispatchEditorFlow(command: AppCommand): boolean {
    switch (command.type) {
      case 'open-editor-menu':
        if (this.state.mode === 'editor') {
          this.dependencies.update({
            ...this.state,
            overlay: { type: 'editor-menu' },
            notice: null,
          })
        }
        break
      case 'save-current-track':
        this.saveCurrentTrack()
        break
      case 'save-as-track':
        this.editorExitFlow.saveAs(command.name)
        break
      case 'save-new-track':
        this.editorExitFlow.saveNew(command.name, command.tags)
        break
      case 'resolve-editor-exit':
        this.editorExitFlow.resolve(command.choice)
        break
      case 'preview-scenery-rotation': {
        const patch = projectSceneryRotation(this.state, command)
        if (!patch) break
        this.dependencies.publishPreview({ ...this.state, ...patch })
        break
      }
      case 'editor':
        this.edit(command.command)
        break
      case 'report-editor-rejection':
        this.dependencies.update({
          ...this.state,
          notice: command.rejection.message,
        })
        break
      default:
        return false
    }
    return true
  }

  private saveCurrentTrack(): void {
    const track = this.state.currentTrack
    if (!track) return
    if (isSharedTrack(track)) {
      if (this.state.mode === 'editor') this.dependencies.dispatch({ type: 'open-track-name', purpose: 'save-as' })
      return
    }
    if (this.editorExitFlow.openFirstSave()) return
    this.dependencies.persist(this.editorSession.save(track), saved => {
      this.dependencies.update({
        ...this.state,
        ...(saved ? { ...this.dependencies.librarySnapshot(), overlay: { type: 'none' } as const } : {}),
        notice: saved ? 'Track saved.' : this.dependencies.trackStore.failureReason?.() === 'track_conflict'
          ? 'This track changed in another window. Your draft is still open; choose Save As to keep it.'
          : 'Save unavailable.',
      })
    })
  }

  private edit(command: EditorCommand): void {
    if (!this.state.currentTrack) return
    const patch = projectEditorCommand(this.state, this.editorSession, command)
    if (patch) this.dependencies.update({ ...this.state, ...patch })
  }
}
