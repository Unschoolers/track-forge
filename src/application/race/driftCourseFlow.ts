import {
  beginDriftDraft, changeDriftDraft, driftDirty, driftLayout, exitDriftDraft,
} from '../editor/driftDraft'
import { withDriftBests } from './driftBests'
import type { AppCommand, AppOverlay, AppSnapshot, DriftDraft, DriftExit, DriftOverlay } from '../appState'
import type { DriftCourseStore, SavedDriftCourse } from '../ports/driftCourseStore'
import { isCarId, type RouteKind } from '@/domain/model'
import { circuit, sprint, type Layout } from '@/domain/race/driftLayouts'

interface Dependencies {
  readonly play: (state: AppSnapshot, draft: DriftDraft) => void
  readonly bests: import('../ports/driftBestStore').DriftBestStore | undefined
  readonly store: DriftCourseStore | undefined
  readonly createId: () => string
  readonly available: (state: AppSnapshot) => boolean
  readonly owner: () => string | undefined
  readonly epoch: () => number | undefined
  readonly trackLibrary: () => Pick<AppSnapshot, 'tracks' | 'scoresByTrack'>
  readonly update: (state: AppSnapshot) => void
}

type CourseCommand = Extract<AppCommand, {
  type: 'prepare-drift' | 'edit-drift-course' | 'draw-drift-course' | 'save-drift-course' | 'choose-drift-course' | 'new-drift-course' | 'delete-drift-course'
}>
type PickerCommand = Extract<CourseCommand, { type: 'new-drift-course' | 'choose-drift-course' | 'delete-drift-course' }>
type Picker = { readonly type: 'track-library'; readonly purpose: 'race' | 'edit' }
type OwnerSession = { readonly owner: string; readonly epoch: number | undefined }
type DriftLibrary = NonNullable<AppSnapshot['driftLibrary']>
type ActivePicker = { readonly overlay: Picker; readonly session: OwnerSession; library: DriftLibrary }

function isPicker(overlay: AppOverlay): overlay is Picker {
  return overlay.type === 'track-library' && (overlay.purpose === 'edit' || overlay.purpose === 'race')
}

function courseAction(command: AppCommand): command is CourseCommand {
  return command.type === 'prepare-drift' || command.type === 'edit-drift-course' ||
    command.type === 'draw-drift-course' || command.type === 'save-drift-course' ||
    command.type === 'choose-drift-course' || command.type === 'new-drift-course' || command.type === 'delete-drift-course'
}

function storageProblem(error: unknown): string {
  return error instanceof Error ? error.message : 'Could not access Drift courses on this device.'
}

/** Private Drift courses never enter the regular track catalog or sync. */
export class DriftCourseFlow {
  private session: OwnerSession | undefined
  private picker: ActivePicker | undefined
  private editorReturn: { readonly overlay: Picker; readonly session: OwnerSession; readonly draft: DriftDraft } | undefined

  constructor(private readonly deps: Dependencies) {}

  openEditor(state: AppSnapshot, owner: string): void {
    this.session = { owner, epoch: this.deps.epoch() }
    this.show(state, { type: 'drift' })
  }

  expired(overlay: AppOverlay, draft?: DriftDraft): boolean {
    const garage = overlay.type === 'garage' && overlay.returnTo === 'drift'
    if (!draft && !garage && overlay.type !== 'drift') return false
    return !this.current(this.session)
  }

  private current(session: OwnerSession | undefined): boolean {
    return !!session && session.owner === this.deps.owner() && session.epoch === this.deps.epoch()
  }

  projectLibrary(state: AppSnapshot): AppSnapshot {
    const driftLibrary = this.libraryFor(state)
    return driftLibrary === state.driftLibrary ? state : { ...state, driftLibrary }
  }

  private libraryFor(state: AppSnapshot): DriftLibrary | undefined {
    const { overlay } = state
    this.retainEditorReturn(overlay)
    const picker = state.mode === 'home' && isPicker(overlay) ? overlay : undefined
    const owner = picker ? this.activeOwner(state) : undefined
    if (!owner || !picker) {
      this.picker = undefined
      return undefined
    }
    if (this.picker?.overlay === picker && this.current(this.picker.session)) return this.picker.library
    const library = this.readLibrary(owner)
    this.picker = { overlay: picker, session: { owner, epoch: this.deps.epoch() }, library }
    return library
  }

  private retainEditorReturn(overlay: AppOverlay): void {
    const previous = this.editorReturn
    if (!previous) return
    const returning = overlay === previous.overlay || ('returnTo' in overlay && overlay.returnTo === previous.overlay)
    if (!returning || !this.current(previous.session)) this.editorReturn = undefined
  }

  private readLibrary(owner: string): DriftLibrary {
    try {
      return { courses: this.store.list(owner) }
    } catch (error) {
      return { courses: [], problem: storageProblem(error) }
    }
  }

  dispatch(state: AppSnapshot, command: AppCommand): boolean {
    // Rotation preview uses the editor's transient renderer and never writes a draft.
    if (command.type === 'preview-scenery-rotation') return false
    const back = command.type === 'close-overlay' && this.canReturn(state.overlay)
    if (!state.driftEditor && !back && !courseAction(command)) return false
    const owner = this.activeOwner(state)
    if (!owner) return this.expireCommand(state, back)
    try {
      if (state.driftEditor) this.draftCommand(state, owner, state.driftEditor, command)
      else if (back) this.back(state)
      else if (courseAction(command)) this.route(state, owner, command)
    } catch (error) {
      this.deps.update({ ...state, notice: storageProblem(error) })
    }
    return true
  }

  private expireCommand(state: AppSnapshot, back: boolean): boolean {
    if (state.driftEditor) this.deps.update(exitDriftDraft(state, state.driftEditor))
    else if (state.driftLibrary) this.deps.update(state)
    return !back || !!state.driftEditor
  }

  private activeOwner(state: AppSnapshot) {
    if (!this.deps.available(state) || this.expired(state.overlay, state.driftEditor)) return undefined
    return this.deps.owner()
  }

  private show(state: AppSnapshot, overlay: AppOverlay, notice: string | null = null) {
    this.deps.update({ ...state, overlay, notice })
  }

  private canReturn(overlay: AppOverlay): boolean {
    return (overlay.type === 'drift' && overlay.solo === true) || this.editorReturn?.overlay === overlay
  }

  private back(state: AppSnapshot): void {
    const { overlay } = state
    if (overlay.type === 'drift' && overlay.solo) {
      this.openLibrary(state, { type: 'track-library', purpose: 'race' })
      return
    }
    const previous = this.editorReturn
    this.editorReturn = undefined
    if (previous?.overlay !== overlay || !this.current(previous.session)) {
      this.show(state, { type: 'none' })
      return
    }
    const { source, initial, course, car } = previous.draft
    this.deps.update(beginDriftDraft(state, source, initial, course, car))
  }

  private get store(): DriftCourseStore {
    if (!this.deps.store) throw new Error('Drift storage is unavailable.')
    return this.deps.store
  }

  private openLibrary(state: AppSnapshot, overlay: Picker) {
    this.show({ ...state, ...this.deps.trackLibrary() }, overlay)
  }

  private draw(state: AppSnapshot, owner: string, route: RouteKind): void {
    if (state.overlay.type !== 'track-name' || state.overlay.purpose !== 'create') return
    const template = route === 'circuit' ? circuit : sprint
    this.session = { owner, epoch: this.deps.epoch() }
    this.deps.update(beginDriftDraft(state, 'edit', { ...template, points: [] }))
  }

  private route(state: AppSnapshot, owner: string, command: CourseCommand): void {
    const { overlay } = state
    if (command.type === 'draw-drift-course') {
      this.draw(state, owner, command.route)
    } else if (command.type === 'prepare-drift' || command.type === 'edit-drift-course') {
      if (overlay.type === 'drift') this.selection(state, overlay, command)
    } else if (this.picker?.overlay === overlay && command.type !== 'save-drift-course') {
      if (this.current(this.picker.session)) this.pick(state, owner, this.picker, command)
      else this.deps.update(state)
    }
  }

  private selection(state: AppSnapshot, overlay: DriftOverlay,
    command: Extract<CourseCommand, { type: 'prepare-drift' | 'edit-drift-course' }>): void {
    if (command.type === 'prepare-drift') {
      const { result, ...selection } = overlay
      if (result && overlay.solo) this.show(state, selection)
    } else if (isCarId(command.car)) {
      this.deps.update(beginDriftDraft(state, overlay.source ?? 'home', overlay.layout ?? sprint, overlay.course, command.car))
    }
  }

  private pick(state: AppSnapshot, owner: string, picker: ActivePicker, command: PickerCommand): void {
    const { overlay, library } = picker
    if (command.type === 'new-drift-course') {
      this.select(state, owner, overlay.purpose, command.route === 'circuit' ? circuit : sprint)
      return
    }
    const course = library.courses.find(item => item.id === command.id)
    if (!course) return
    if (command.type === 'choose-drift-course') {
      this.select(state, owner, overlay.purpose, course.layout, course)
      return
    }
    this.store.remove(owner, course.id, course.revision)
    if (this.editorReturn?.draft.course?.id === course.id) this.editorReturn = undefined
    picker.library = { courses: library.courses.filter(item => item !== course) }
    this.show(state, overlay, 'Drift course deleted.')
  }

  private select(state: AppSnapshot, owner: string, source: Picker['purpose'], layout: Layout, course?: SavedDriftCourse) {
    this.session = { owner, epoch: this.deps.epoch() }
    this.editorReturn = undefined
    if (source === 'edit') {
      this.deps.update(beginDriftDraft(state, source, layout, course))
      return
    }
    const solo: DriftOverlay = { type: 'drift', source, layout, solo: true, ...(course ? { course } : {}) }
    this.show(state, withDriftBests(solo, owner, state.preferences, this.deps.bests))
  }

  private draftCommand(state: AppSnapshot, owner: string, draft: DriftDraft, command: AppCommand): void {
    if (command.type === 'resolve-editor-exit') {
      if (state.overlay.type === 'editor-exit') this.resolve(state, owner, draft, command.choice)
      return
    }
    if (command.type === 'save-drift-course') {
      if (state.overlay.type === 'drift-save') this.save(state, owner, draft, command)
      return
    }
    if (command.type === 'close-overlay' && state.overlay.type !== 'none') {
      this.deps.update(changeDriftDraft(state, draft, command))
      return
    }
    if (command.type === 'test-drive-editor') {
      if (state.overlay.type === 'none' && !state.editor.gestureStart && !draft.issue) this.deps.play(state, draft)
      return
    }
    this.edit(state, owner, draft, command)
  }

  private edit(state: AppSnapshot, owner: string, draft: DriftDraft, command: AppCommand): void {
    if (command.type === 'open-track-library' && command.purpose !== 'edit') return
    if (command.type === 'go-home' || command.type === 'open-track-library' || command.type === 'close-overlay') {
      const exit = command.type === 'open-track-library' ? 'library' : 'home'
      if (driftDirty(state, draft)) this.show({ ...state, driftEditor: { ...draft, exit } }, { type: 'editor-exit' })
      else this.leave(state, owner, draft, exit)
      return
    }
    const next = changeDriftDraft(state, draft, command)
    if (next !== state) this.deps.update(next)
  }

  private resolve(state: AppSnapshot, owner: string, draft: DriftDraft,
    choice: Extract<AppCommand, {type: 'resolve-editor-exit'}>['choice']): void {
    if (choice === 'discard') this.leave(state, owner, draft, draft.exit)
    else if (choice === 'cancel') this.show({ ...state, driftEditor: { ...draft, exit: undefined } }, { type: 'none' })
    else this.show(state, { type: 'drift-save', copy: choice === 'save-as' })
  }

  private leave(state: AppSnapshot, owner: string, draft: DriftDraft, exit: DriftExit = 'home'): void {
    const restored = exitDriftDraft(state, draft)
    if (exit === 'home') this.deps.update(restored)
    else {
      const overlay: Picker = { type: 'track-library', purpose: 'edit' }
      this.editorReturn = { overlay, draft, session: { owner, epoch: this.deps.epoch() } }
      this.openLibrary(restored, overlay)
    }
  }

  private save(state: AppSnapshot, owner: string, draft: DriftDraft,
    command: Extract<CourseCommand, { type: 'save-drift-course' }>): void {
    if (draft.issue || state.editor.gestureStart) {
      this.deps.update({ ...state, notice: draft.issue ?? 'Finish drawing first.' })
      return
    }
    const previous = command.copy ? undefined : draft.course
    const course = this.store.save(owner, {
      id: previous?.id ?? this.deps.createId(), name: command.name,
      revision: previous?.revision ?? 0, layout: driftLayout(state, draft),
    })
    const saved = { ...draft, course, initial: course.layout, exit: undefined }
    const currentTrack = state.currentTrack && { ...state.currentTrack, name: course.name }
    const next = { ...state, currentTrack, driftEditor: saved }
    if (draft.exit) this.leave(next, owner, saved, draft.exit)
    else this.show(next, { type: 'none' }, 'Drift course saved on this device.')
  }
}
