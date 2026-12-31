import { opensDriftSolo } from '../appState'
import type { AppCommand, AppOverlay, AppSnapshot, DriftLibraryOverlay, DriftOverlay } from '../appState'
import type { DriftCourseStore, SavedDriftCourse } from '../ports/driftCourseStore'
import { isCarId, type RouteKind } from '@/domain/model'
import { circuit, sprint } from '@/domain/race/driftLayouts'

interface Dependencies {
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

  expired(overlay: AppOverlay): boolean {
    if (overlay.type !== 'drift' && overlay.type !== 'drift-library' && overlay.type !== 'drift-garage') return false
    return !this.session || this.session.owner !== this.deps.owner() || this.session.epoch !== this.deps.epoch()
  }

  dispatch(state: AppSnapshot, command: AppCommand): boolean {
    const back = command.type === 'close-overlay' && this.canReturn(state.overlay)
    if (!back && !courseAction(command)) return false
    const owner = this.deps.owner()
    if (!owner || !this.deps.available() || this.expired(state.overlay)) return true
    try {
      if (back) this.back(state, owner)
      else if (courseAction(command)) this.route(state, owner, command)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not access Drift courses on this device.'
      this.deps.update({ ...state, notice: message })
    }
    return true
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
    this.show(state, { type: 'drift', source, layout: { ...template, points: [] } })
  }

  private route(state: AppSnapshot, owner: string, command: CourseCommand): void {
    const { overlay } = state
    if (command.type === 'open-drift-library') {
      const source = librarySource(overlay)
      if (source) this.library(state, owner, source, overlay.type === 'drift' ? overlay : undefined)
    } else if (command.type === 'draw-drift-course') {
      this.draw(state, owner, command.route)
    } else if (command.type === 'prepare-drift' || command.type === 'edit-drift-course' || command.type === 'save-drift-course') {
      if (overlay.type === 'drift') this.selection(state, owner, overlay, command)
    } else if (overlay.type === 'drift-library') {
      this.pick(state, owner, overlay, command)
    }
  }

  private selection(state: AppSnapshot, owner: string, overlay: DriftOverlay,
    command: Extract<CourseCommand, { type: 'prepare-drift' | 'edit-drift-course' | 'save-drift-course' }>): void {
    if (command.type === 'save-drift-course') {
      if (!overlay.solo && isCarId(command.car)) this.save(state, owner, overlay, command)
      return
    }
    if (!overlay.solo) return
    const { result, solo, ...selection } = overlay
    if (command.type === 'prepare-drift') {
      if (result) this.show(state, { ...selection, solo })
    } else if (isCarId(command.car)) {
      this.show(state, { ...selection, car: command.car })
    }
  }

  private pick(state: AppSnapshot, owner: string, library: DriftLibraryOverlay,
    command: Extract<CourseCommand, { type: 'new-drift-course' | 'choose-drift-course' | 'delete-drift-course' }>): void {
    const { source, courses } = library
    const intent = opensDriftSolo(library) ? { solo: true } as const : {}
    if (command.type === 'new-drift-course') {
      const layout = command.route === 'circuit' ? circuit : sprint
      this.show(state, { type: 'drift', source, layout, ...intent })
      return
    }
    const course = courses.find(item => item.id === command.id)
    if (!course) return
    if (command.type === 'choose-drift-course') {
      this.show(state, { type: 'drift', source, course, layout: course.layout, ...intent })
      return
    }
    this.store.remove(owner, course.id, course.revision)
    const editor = library.editor?.course?.id === course.id ? undefined : library.editor
    this.show(state, { type: 'drift-library', source, courses: courses.filter(item => item !== course),
      ...(editor ? { editor } : {}) }, 'Drift course deleted.')
  }

  private save(state: AppSnapshot, owner: string, editor: DriftOverlay,
    command: Extract<CourseCommand, { type: 'save-drift-course' }>): void {
    const previous = command.copy ? undefined : editor.course
    const request: SavedDriftCourse = {
      id: previous?.id ?? this.deps.createId(), name: command.name,
      revision: previous?.revision ?? 0, layout: command.layout,
    }
    const course = this.store.save(owner, request)
    this.show(state, { type: 'drift', source: editor.source ?? 'home', layout: course.layout, car: command.car, course },
      'Drift course saved on this device.')
  }
}
