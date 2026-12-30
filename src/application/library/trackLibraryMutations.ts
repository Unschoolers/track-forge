import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { Track, TrackId } from '@/domain/model'
import type { ScoreEntry, TrackStore } from '@/application/ports/storage'
import type { EditorGameCoordinator } from '@/application/editor/editorGameCoordinator'
import { createEditorState } from '@/domain/editor/editorState'
import type { TrackLibraryService, TrackMutationResult } from './trackLibraryService'
import type { TrackLibraryTransactions } from './trackLibraryTransactions'

interface TrackLibraryMutationDependencies {
  readonly library: Pick<TrackLibraryService, 'list' | 'setTags' | 'create' | 'renameDraft' | 'rename' | 'delete'>
  readonly transactions: Pick<TrackLibraryTransactions, 'completePersistence' | 'importTrack'>
  readonly editor: Pick<EditorGameCoordinator, 'startDraft' | 'discardPendingSave'>
  readonly trackStore: Pick<TrackStore, 'failureReason'>
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly now: () => number
  readonly creator: () => { readonly id: string; readonly name: string } | undefined
  readonly librarySnapshot: () => Pick<AppSnapshot, 'tracks' | 'scoresByTrack'>
  readonly scoresForTracks: (tracks: readonly Track[]) => Readonly<Record<string, readonly ScoreEntry[]>>
}

/** Owns track mutations and their persistence completion projections. */
export class TrackLibraryMutations {
  constructor(private readonly dependencies: TrackLibraryMutationDependencies) {}

  private get state(): AppSnapshot { return this.dependencies.snapshot() }
  private get library(): TrackLibraryMutationDependencies['library'] { return this.dependencies.library }

  dispatch(command: AppCommand): boolean {
    switch (command.type) {
      case 'set-track-tags':
        this.saveTags(command)
        break
      case 'start-track-draft':
        this.dependencies.editor.startDraft(command.routeKind)
        break
      case 'create-track':
        this.dependencies.transactions.completePersistence(this.library.create(command.name, this.dependencies.creator()), result => this.applyTrackMutation(result, true))
        break
      case 'rename-track':
        if (this.state.currentTrack) {
          const mutation = this.state.mode === 'editor'
            ? this.library.renameDraft(this.state.currentTrack, command.name)
            : this.library.rename(this.state.currentTrack.id, command.name)
          this.dependencies.transactions.completePersistence(mutation, result => {
            if (!result.ok) {
              this.dependencies.update({ ...this.state, notice: result.message })
            } else {
              const track = this.state.mode === 'editor'
                ? { ...result.track, updatedAt: this.dependencies.now() }
                : result.track
              this.dependencies.update({
                ...this.state,
                currentTrack: track,
                tracks: this.library.list().map((item) => item.id === track.id ? track : item),
                overlay: { type: 'none' },
                notice: null,
              })
            }
          })
        }
        break
      case 'import-track':
        // The transaction owns rejection logging, persistence cleanup and the failure notice.
        void this.dependencies.transactions.importTrack(command.content, command.preserveUi)
        break
      default:
        return false
    }
    return true
  }

  private saveTags({ id, tags }: Extract<AppCommand, { type: 'set-track-tags' }>): void {
    const { overlay, currentTrack } = this.state
    const fromLibrary = overlay.type === 'track-library' && overlay.purpose === 'edit'
    const fromEditor = overlay.type === 'editor-menu' && currentTrack?.id === id
    if (!fromLibrary && !fromEditor) return
    this.dependencies.transactions.completePersistence(this.library.setTags(id, tags), result => {
      if (!result.ok) {
        this.dependencies.update({ ...this.state, notice: result.message })
        return
      }
      // Keep unsaved geometry and names while updating the editor's metadata.
      const current = this.state.currentTrack
      this.dependencies.update({
        ...this.state,
        currentTrack: current?.id === id ? { ...current, tags } : current,
        tracks: this.library.list(),
        notice: fromEditor ? 'Tags saved.' : null,
      })
    })
  }

  applyTrackMutation(
    result: TrackMutationResult,
    enterEditor: boolean,
  ): void {
    if (!result.ok) {
      this.dependencies.update({ ...this.state, notice: result.message })
      return
    }
    this.dependencies.editor.discardPendingSave()
    const library = this.dependencies.librarySnapshot()
    this.dependencies.update({
      ...this.state,
      mode: enterEditor ? 'editor' : this.state.mode,
      cup: enterEditor ? null : this.state.cup ?? null,
      paused: false,
      overlay: { type: 'none' },
      currentTrack: result.track,
      ...library,
      editor: createEditorState(
        result.track.points,
        result.track.trees,
        result.track.start,
        result.track.terrain,
        result.track,
      ),
      notice: null,
    })
  }

  deleteTrack(id: TrackId): void {
    const deletingCurrent = this.state.currentTrack?.id === id
    const previousNotice = this.state.notice
    this.dependencies.transactions.completePersistence(this.library.delete(id), deleted => {
      if (!deleted) {
        const conflict = this.dependencies.trackStore.failureReason?.() === 'track_conflict'
        this.dependencies.update({ ...this.state, notice: conflict
          ? 'This track changed in another window. Refresh the page before deleting it.'
          : 'Track could not be deleted.' })
        return
      }
      if (this.state.currentTrack?.id === id) {
        this.dependencies.editor.discardPendingSave()
      }
      const tracks = this.library.list()
      const currentTrack =
        this.state.currentTrack?.id === id
          ? (tracks[0] ?? null)
          : this.state.currentTrack
      this.dependencies.update({
        ...this.state,
        tracks,
        scoresByTrack: this.dependencies.scoresForTracks(tracks),
        currentTrack,
        editor:
          this.state.currentTrack?.id === id
            ? createEditorState(
                currentTrack?.points ?? [],
                currentTrack?.trees ?? [],
                currentTrack?.start,
                currentTrack?.terrain,
                currentTrack ?? {},
              )
            : this.state.editor,
        notice: deletingCurrent ? null : previousNotice,
      })
    })
  }

}
