import { normalizeTrackName } from '@/application/library/trackName'
import type { DriftCourseStore, SavedDriftCourse } from '@/application/ports/driftCourseStore'
import { type KeyValueStore, readStorageValue } from '@/application/ports/storage'
import { type Layout, normalizeDriftLayout } from '@/domain/race/driftLayouts'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'

const FORMAT_VERSION = 1
const MAX_COURSES = 64
const MAX_STORAGE_LENGTH = 128_000
const MAX_OWNER_LENGTH = 256
const MAX_ID_LENGTH = 64

interface StoredLayout {
  readonly points: readonly { readonly x: number; readonly y: number }[]
  readonly seconds: number
  readonly laps: number
  readonly routeKind: Layout['routeKind']
}

interface StoredCourse {
  readonly id: string
  readonly name: string
  readonly revision: number
  readonly layout: StoredLayout
}

interface StoredEnvelope {
  readonly version: typeof FORMAT_VERSION
  readonly courses: readonly StoredCourse[]
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validOwner(owner: string): string {
  if (typeof owner !== 'string' || owner.length === 0 || owner.length > MAX_OWNER_LENGTH || owner.trim() !== owner) {
    throw new TypeError('Invalid Drift course owner.')
  }
  try {
    return `${STORAGE_KEYS.adminDriftCourses}:${encodeURIComponent(owner)}`
  } catch {
    throw new TypeError('Invalid Drift course owner.')
  }
}

function validId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= MAX_ID_LENGTH && /^[a-zA-Z0-9_-]+$/u.test(id)
}

function canonicalName(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('Invalid Drift course name.')
  const normalized = normalizeTrackName(value)
  if (!normalized.ok) throw new TypeError(normalized.message)
  return normalized.name
}

function normalizedLayout(value: unknown): Layout {
  try {
    return normalizeDriftLayout(value)
  } catch {
    throw new TypeError('Invalid Drift course layout.')
  }
}

function freezeCourse(course: SavedDriftCourse): SavedDriftCourse {
  const { layout } = course
  return Object.freeze({
    id: course.id,
    name: course.name,
    revision: course.revision,
    layout: Object.freeze({
      points: Object.freeze(layout.points.map((point) => Object.freeze({ ...point }))),
      laps: layout.laps,
      seconds: layout.seconds,
      routeKind: layout.routeKind,
    }),
  })
}

function parseStoredCourse(value: unknown): SavedDriftCourse {
  if (
    !record(value) ||
    !validId(value.id) ||
    typeof value.revision !== 'number' ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 1
  ) {
    throw new TypeError('Saved Drift course data is invalid.')
  }
  const name = canonicalName(value.name)
  if (name !== value.name || !record(value.layout)) throw new TypeError('Saved Drift course data is invalid.')
  const layout = normalizedLayout(value.layout)
  return freezeCourse({ id: value.id, name, revision: value.revision, layout })
}

function parseEnvelope(raw: string | null | undefined): readonly SavedDriftCourse[] {
  if (raw === null) return []
  if (raw === undefined || raw.length > MAX_STORAGE_LENGTH) throw new Error('Could not read saved Drift courses.')
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new Error('Saved Drift course data is invalid.')
  }
  if (
    !record(value) ||
    value.version !== FORMAT_VERSION ||
    !Array.isArray(value.courses) ||
    value.courses.length > MAX_COURSES
  )
    throw new Error('Saved Drift course data is invalid.')
  const courses = value.courses.map(parseStoredCourse)
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const course of courses) {
    const name = course.name.toLowerCase()
    if (ids.has(course.id) || names.has(name)) throw new Error('Saved Drift course data is invalid.')
    ids.add(course.id)
    names.add(name)
  }
  return courses
}

function storedLayout(layout: Layout): StoredLayout {
  return {
    points: layout.points.map(({ x, y }) => ({ x, y })),
    seconds: layout.seconds,
    laps: layout.laps,
    routeKind: layout.routeKind,
  }
}

function encode(courses: readonly SavedDriftCourse[]): string {
  const envelope: StoredEnvelope = {
    version: FORMAT_VERSION,
    courses: courses.map((course) => ({
      id: course.id,
      name: course.name,
      revision: course.revision,
      layout: storedLayout(course.layout),
    })),
  }
  return JSON.stringify(envelope)
}

function readCourses(storage: KeyValueStore, key: string): readonly SavedDriftCourse[] {
  let raw: string | null | undefined
  try {
    raw = readStorageValue(storage, key)
  } catch {
    throw new Error('Could not read saved Drift courses.')
  }
  return parseEnvelope(raw)
}

function writeCourses(
  storage: KeyValueStore,
  key: string,
  courses: readonly SavedDriftCourse[],
  message: string,
): void {
  try {
    const raw = encode(courses)
    if (raw.length <= MAX_STORAGE_LENGTH && storage.set(key, raw)) return
  } catch {
    throw new Error(message)
  }
  throw new Error(message)
}

function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

function validateInput(course: SavedDriftCourse): SavedDriftCourse {
  if (!record(course) || !validId(course.id) || !Number.isSafeInteger(course.revision) || course.revision < 0) {
    throw new TypeError('Invalid Drift course.')
  }
  return freezeCourse({
    id: course.id,
    name: canonicalName(course.name),
    revision: course.revision,
    layout: normalizedLayout(course.layout),
  })
}

export class BrowserDriftCourseRepository implements DriftCourseStore {
  constructor(private readonly storage: KeyValueStore) {}

  list(owner: string): readonly SavedDriftCourse[] {
    return Object.freeze([...readCourses(this.storage, validOwner(owner))])
  }

  save(owner: string, input: SavedDriftCourse): SavedDriftCourse {
    const key = validOwner(owner)
    const course = validateInput(input)
    const current = [...readCourses(this.storage, key)]
    const index = current.findIndex((item) => item.id === course.id)
    const existing = current[index]
    if ((!existing && course.revision !== 0) || (existing && existing.revision !== course.revision)) {
      throw new Error('Drift course changed since it was loaded. Reload and try again.')
    }
    if (current.some((item) => item.id !== course.id && sameName(item.name, course.name))) {
      throw new Error('A Drift course with that name already exists.')
    }
    if (!existing && current.length >= MAX_COURSES) throw new Error('Saved Drift course limit reached.')
    if (course.revision === Number.MAX_SAFE_INTEGER) throw new RangeError('Drift course revision limit reached.')
    const saved = freezeCourse({ ...course, revision: course.revision + 1 })
    if (existing) current[index] = saved
    else current.push(saved)
    writeCourses(this.storage, key, current, 'Could not save Drift course on this device.')
    return saved
  }

  remove(owner: string, id: string, revision: number): void {
    const key = validOwner(owner)
    if (!validId(id) || !Number.isSafeInteger(revision) || revision < 1)
      throw new TypeError('Invalid Drift course revision.')
    const current = [...readCourses(this.storage, key)]
    const index = current.findIndex((course) => course.id === id)
    const existing = current[index]
    if (!existing || existing.revision !== revision) {
      throw new Error('Drift course changed since it was loaded. Reload and try again.')
    }
    current.splice(index, 1)
    writeCourses(this.storage, key, current, 'Could not remove Drift course from this device.')
  }
}
