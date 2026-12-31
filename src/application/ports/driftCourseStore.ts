import type { Layout } from '@/domain/race/driftLayouts'

export interface SavedDriftCourse {
  readonly id: string
  readonly name: string
  readonly revision: number
  readonly layout: Layout
}

/** Device-local Drift courses scoped to the authenticated owner. */
export interface DriftCourseStore {
  list(owner: string): readonly SavedDriftCourse[]
  /** Revision zero inserts; an existing revision is an optimistic concurrency token. */
  save(owner: string, course: SavedDriftCourse): SavedDriftCourse
  remove(owner: string, id: string, revision: number): void
}
