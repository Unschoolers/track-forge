import type { Layout } from '@/domain/race/driftLayouts'
import { adjustCheckpointTimes, playgroundGates } from '@/application/playground/sections'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { Persistence, TrackStore } from '@/application/ports/storage'
import type { TrackLibraryService, TrackMutationResult } from '@/application/library/trackLibraryService'
import type { QuestEvent } from '@/domain/progression/quests'
import { isCarId, type RouteKind, type Track } from '@/domain/model'
import type { EditorCommand } from '@/domain/editor/editorState'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { validateTrack } from '@/domain/track/trackValidation'
import { EditorSession } from './editorSession'
import { EditorExitFlow } from './editorExitFlow'
import { isEditorUiCommand, reduceEditorUi } from './editorUiReducer'
import { projectEditorCommand, projectSceneryRotation } from './editorCommandProjection'
import { canAuthorPlayground } from '@/application/playground/access'

import type { ArcadeStorage } from './arcadeDraft'

function canSelectTestCar(state: AppSnapshot, car: unknown): boolean {
  return state.mode === 'editor' && !state.editor.objectives && !isSharedTrack(state.currentTrack) && isCarId(car)
}

interface EditorGameDependencies extends ArcadeStorage {
  readonly trackStore: TrackStore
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

  startDraft(routeKind?: RouteKind, drift?: Layout): void { this.editorExitFlow.startDraft(routeKind, drift) }

  cancelExit(): void { this.editorExitFlow.resolve('cancel') }

  discardPendingSave(): void { this.editorSessionInstance?.discardPendingSave() }

  // Keep the lightweight snapshot available for existing consumers, but do not
  // instantiate editor services on Home, race, or unrelated navigation paths.
  private get editorSession(): EditorSession {
    this.editorSessionInstance ??= new EditorSession(this.dependencies.trackStore, this.dependencies.now, this.dependencies.hasCloud
      ? (track, previous) => {
        if (track.drift || isSeededTrack(track) || isSharedTrack(track)) return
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
      geometry: this.dependencies.geometry,
      arcadeStore: this.dependencies.arcadeStore,
      cloud: this.dependencies.cloud,
      snapshot: () => this.state,
      update: (state) => this.dependencies.update(state),
      dispatch: (command) => this.dependencies.dispatch(command),
      editorSession: this.editorSession,
      library: this.dependencies.library,
      trackStore: this.dependencies.trackStore,
      librarySnapshot: () => this.dependencies.librarySnapshot(),
      creator: () => this.dependencies.creator(),
      now: this.dependencies.now,
      applyTrackMutation: (result) => this.dependencies.applyTrackMutation(result),
      persist: (result, complete) => this.dependencies.persist(result, complete),
    })
    return this.editorExitFlowInstance
  }

  dispatchEditorUi(command: AppCommand): boolean {
    if (!isEditorUiCommand(command)) return false
    const rules = this.state.editor.objectives
    if (command.type === 'select-editor-test-car' && !canSelectTestCar(this.state, command.car)) return true
    if (rules && rules.kind !== 'time-bomb' && command.type === 'set-editor-tool' && command.tool === 'tree') {
      this.openArcadeTool({ type: 'arcade-tool', selection: { mode: 'objects', index: -1 } })
      return true
    }
    this.dependencies.update({
      ...this.state,
      editorUi: reduceEditorUi(this.state.editorUi, command, this.state.editor.environmentId),
    })
    return true
  }

  private openMenu(section?: 'review'): void {
    const state = this.state
    if (state.mode !== 'editor') return
    if (section && (isSharedTrack(state.currentTrack) || state.editor.gestureStart)) return
    this.dependencies.update({ ...state, overlay: section ? { type: 'editor-menu', section } : { type: 'editor-menu' }, notice: null })
  }

  private openArcadeTool(command: Extract<AppCommand, { type: 'arcade-tool' }>) {
    const { editor, editorUi } = this.state
    if (!editor.objectives || !canAuthorPlayground(this.state)) return
    const selection = command.selection
    const tool = editor.objectives.kind === 'time-bomb' ? 'checkpoint' : 'tree'
    const track = this.state.currentTrack
    const needsGates = tool === 'checkpoint' && (!track || !playgroundGates(editor, this.dependencies.geometry.get(track)).length)
    const ui = reduceEditorUi(editorUi, { type: 'set-editor-tool', tool }, editor.environmentId)
    const { sceneryCopy: _copy, ...rest } = ui
    this.dependencies.update({ ...this.state, editorUi: { ...rest, selectedScenery: null, arcadeTool: needsGates ? undefined : selection },
      notice: needsGates ? 'Place a checkpoint to set section times.' : null })
  }

  private dispatchArcadeDraft(command: AppCommand): boolean {
    if (command.type === 'start-track-draft' && command.game) this.editorExitFlow.openArcade(command.game)
    else if (command.type === 'edit-arcade-track') this.editorExitFlow.openArcade(command.saved.level.rules.kind, command.saved)
    else if (command.type === 'arcade-tool') this.openArcadeTool(command)
    else return false
    return true
  }

  dispatchEditorFlow(command: AppCommand): boolean {
    if (this.dispatchArcadeDraft(command)) return true
    switch (command.type) {
      case 'open-editor-menu':
        this.openMenu(command.section)
        break
      case 'save-current-track':
        this.saveCurrentTrack()
        break
      case 'save-as-track':
        this.editorExitFlow.saveAs(command.name, command.game, command.routeKind)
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
    const track = this.editorExitFlow.trackForSave()
    if (!track) return
    if (isSharedTrack(track)) {
      if (this.state.mode === 'editor') this.dependencies.dispatch({ type: 'open-track-name', purpose: 'save-as' })
      return
    }
    if (this.editorExitFlow.openFirstSave() || this.editorExitFlow.saveArcade()) return
    this.dependencies.persist(this.editorSession.save(track), saved => {
      this.dependencies.update({
        ...this.state,
        ...(saved ? { ...this.dependencies.librarySnapshot(), currentTrack: track, overlay: { type: 'none' } as const } : {}),
        notice: saved ? 'Track saved.' : this.dependencies.trackStore.failureReason?.() === 'track_conflict'
          ? 'This track changed in another window. Your draft is still open; choose Save As to keep it.'
          : 'Save unavailable.',
      })
    })
  }

  private edit(command: EditorCommand): void {
    if (!this.state.currentTrack) return
    if (this.state.editor.objectives && !canAuthorPlayground(this.state)) return
    const patch = projectEditorCommand(this.state, this.editorSession, command)
    if (!patch) return
    if (command.type === 'toggle-recovery-checkpoint' && patch.editor?.objectives?.kind === 'time-bomb') {
      const track = this.state.currentTrack
      const editor = adjustCheckpointTimes(patch.editor, track, this.dependencies.geometry.get(track))
      this.dependencies.update({ ...this.state, ...patch, editor })
      return
    }
    this.dependencies.update({ ...this.state, ...patch })
  }
}
