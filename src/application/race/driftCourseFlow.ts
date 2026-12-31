import {
  beginDriftDraft, changeDriftDraft, driftDirty, driftLayout, exitDriftDraft,
} from '../editor/driftDraft'
import { withDriftBests } from './driftBests'
import { opensDriftSolo } from '../appState'
import type { AppCommand, AppOverlay, AppSnapshot, DriftDraft, DriftExit, DriftLibraryOverlay, DriftOverlay } from '../appState'
import type { DriftCourseStore, SavedDriftCourse } from '../ports/driftCourseStore'
import { isCarId, type RouteKind } from '@/domain/model'
import { circuit, sprint, type Layout } from '@/domain/race/driftLayouts'

interface Dependencies {
  readonly play: (state: AppSnapshot, draft: DriftDraft) => void
  readonly bests: import('../ports/driftBestStore').DriftBestStore | undefined
  readonly store: DriftCourseStore | undefined
  readonly createId: () => string
  readonly available: () => boolean
  readonly owner: () => string | undefined
  readonly epoch: () => number | undefined
  readonly update: (state: AppSnapshot) => void
}

type CourseCommand = Extract<AppCommand, {
  type: 'prepare-drift' | 'edit-drift-course' | 'open-drift-library' | 'draw-drift-course' | 'save-drift-course' | 'choose-drift-course' | 'new-drift-course' | 'delete-drift-course'
}>

function courseAction(command: AppCommand): command is CourseCommand {
  return command.type === 'prepare-drift' || command.type === 'edit-drift-course' ||
    command.type === 'open-drift-library' || command.type === 'draw-drift-course' || command.type === 'save-drift-course' ||
    command.type === 'choose-drift-course' || command.type === 'new-drift-course' || command.type === 'delete-drift-course'
}

function librarySource(overlay: AppOverlay): DriftLibraryOverlay['source'] | undefined {
  if (overlay.type === 'none') return 'home'
  if (overlay.type === 'drift') return overlay.source ?? 'home'
  if (overlay.type === 'track-library' && (overlay.purpose === 'edit' || overlay.purpose === 'race')) return overlay.purpose
  return undefined
}

function drawingSource(overlay: AppOverlay) {
  if (overlay.type === 'drift-library') return overlay.source
  return overlay.type === 'track-name' && overlay.purpose === 'create' ? 'edit' : undefined
}

/** Private Drift courses never enter the regular track catalog or sync. */
export class DriftCourseFlow {
  private session: { owner: string; epoch: number | undefined } | undefined

  constructor(private readonly deps: Dependencies) {}

  openEditor(state: AppSnapshot, owner: string): void {
    this.session = { owner, epoch: this.deps.epoch() }
    this.show(state, { type: 'drift' })
  }

  expired(overlay: AppOverlay, draft?: DriftDraft): boolean {
    const garage = overlay.type === 'garage' && overlay.returnTo === 'drift'
    if (!draft && !garage && overlay.type !== 'drift' && overlay.type !== 'drift-library') return false
    return !this.session || this.session.owner !== this.deps.owner() || this.session.epoch !== this.deps.epoch()
  }

  dispatch(state: AppSnapshot, command: AppCommand): boolean {
    // Rotation preview uses the editor's transient renderer and never writes a draft.
    if (command.type === 'preview-scenery-rotation') return false
    const back = command.type === 'close-overlay' && this.canReturn(state.overlay)
    if (!state.driftEditor && !back && !courseAction(command)) return false
    const owner = this.activeOwner(state)
    if (!owner) return this.closeExpired(state)
    try {
      if (state.driftEditor) this.draftCommand(state, owner, state.driftEditor, command)
      else if (back) this.back(state, owner)
      else if (courseAction(command)) this.route(state, owner, command)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not access Drift courses on this device.'
      this.deps.update({ ...state, notice: message })
    }
    return true
  }

  private closeExpired(state: AppSnapshot) {
    if (state.driftEditor) this.deps.update(exitDriftDraft(state, state.driftEditor))
    return true
  }

  private activeOwner(state: AppSnapshot) {
    if (!this.deps.available() || this.expired(state.overlay, state.driftEditor)) return undefined
    return this.deps.owner()
  }

  private show(state: AppSnapshot, overlay: AppOverlay, notice: string | null = null) {
    this.deps.update({ ...state, overlay, notice })
  }

  private canReturn(overlay: AppOverlay): boolean {
    return overlay.type === 'drift-library' || (overlay.type === 'drift' && !!overlay.source)
  }

  private back(state: AppSnapshot, owner: string): void {
    const { overlay } = state
    if (overlay.type === 'drift' && overlay.source) {
      this.library(state, owner, overlay.source)
    } else if (overlay.type === 'drift-library') {
      if (overlay.editor?.layout && overlay.source === 'edit') {
        const { layout, course, car } = overlay.editor
        this.deps.update(beginDriftDraft(state, overlay.source, layout, course, car))
        return
      }
      this.show(state, overlay.editor ?? (overlay.source === 'home' ? { type: 'none' } :
        { type: 'track-library', purpose: overlay.source }))
    }
  }

  private get store(): DriftCourseStore {
    if (!this.deps.store) throw new Error('Drift storage is unavailable.')
    return this.deps.store
  }

  private library(state: AppSnapshot, owner: string, source: DriftLibraryOverlay['source'], editor?: DriftOverlay) {
    const courses = this.store.list(owner)
    this.session = { owner, epoch: this.deps.epoch() }
    this.show(state, { type: 'drift-library', source, courses, ...(editor ? { editor } : {}) })
  }

  private draw(state: AppSnapshot, owner: string, route: RouteKind): void {
    const source = drawingSource(state.overlay)
    if (!source) return
    const template = route === 'circuit' ? circuit : sprint
    this.session = { owner, epoch: this.deps.epoch() }
    this.deps.update(beginDriftDraft(state, source, { ...template, points: [] }))
  }

  private route(state: AppSnapshot, owner: string, command: CourseCommand): void {
    const { overlay } = state
    if (command.type === 'open-drift-library') {
      const source = librarySource(overlay)
      if (source) this.library(state, owner, source, overlay.type === 'drift' ? overlay : undefined)
    } else if (command.type === 'draw-drift-course') {
      this.draw(state, owner, command.route)
    } else if (command.type === 'prepare-drift' || command.type === 'edit-drift-course') {
      if (overlay.type === 'drift') this.selection(state, overlay, command)
    } else if (overlay.type === 'drift-library' && command.type !== 'save-drift-course') {
      this.pick(state, owner, overlay, command)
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

  private pick(state: AppSnapshot, owner: string, library: DriftLibraryOverlay,
    command: Extract<CourseCommand, { type: 'new-drift-course' | 'choose-drift-course' | 'delete-drift-course' }>): void {
    const { source, courses } = library
    if (command.type === 'new-drift-course') {
      this.select(state, owner, library, command.route === 'circuit' ? circuit : sprint)
      return
    }
    const course = courses.find(item => item.id === command.id)
    if (!course) return
    if (command.type === 'choose-drift-course') {
      this.select(state, owner, library, course.layout, course)
      return
    }
    this.store.remove(owner, course.id, course.revision)
    const editor = library.editor?.course?.id === course.id ? undefined : library.editor
    this.show(state, { type: 'drift-library', source, courses: courses.filter(item => item !== course),
      ...(editor ? { editor } : {}) }, 'Drift course deleted.')
  }

  private select(state: AppSnapshot, owner: string, library: DriftLibraryOverlay, layout: Layout, course?: SavedDriftCourse) {
    const { source } = library
    if (!opensDriftSolo(library)) {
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
    this.edit(state, owner, draft, command)
  }

  private edit(state: AppSnapshot, owner: string, draft: DriftDraft, command: AppCommand): void {
    if (command.type === 'go-home' || command.type === 'open-track-library' ||
      command.type === 'open-drift-library' || command.type === 'close-overlay') {
      const exit = command.type === 'go-home' ? 'home' : 'library'
      if (driftDirty(state, draft)) this.show({ ...state, driftEditor: { ...draft, exit } }, { type: 'editor-exit' })
      else this.leave(state, owner, draft, exit)
      return
    }
    if (command.type === 'test-drive-editor') {
      if (state.overlay.type === 'none' && !state.editor.gestureStart && !draft.issue) this.deps.play(state, draft)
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
      const editor: DriftOverlay | undefined = draft.source === 'edit' ? {
        type: 'drift', source: draft.source, layout: draft.initial, car: draft.car,
        ...(draft.course ? { course: draft.course } : {}),
      } : undefined
      this.library(restored, owner, draft.source, editor)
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
