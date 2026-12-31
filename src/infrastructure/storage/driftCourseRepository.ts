import { normalizeTrackName } from '@/application/library/trackName'
import type { DriftCourseStore, SavedDriftCourse } from '@/application/ports/driftCourseStore'
import { type KeyValueStore, readStorageValue } from '@/application/ports/storage'
import { driftAppearance, type DriftAppearance } from '@/domain/race/driftAppearance'
import { type Layout, normalizeDriftLayout } from '@/domain/race/driftLayouts'
import { nestedAppearances, type EnvironmentAppearance } from '@/domain/track/environmentAppearance'
import { MAX_TRACK_EXPORT_CHARS } from '@/domain/track/trackCodec'
import { driftOwnerKey } from '@/infrastructure/storage/storageKeys'

const LEGACY_FORMAT = 1
const APPEARANCE_FORMAT = 2
const MAX_COURSES = 64
const LEGACY_STORAGE_LENGTH = 128_000
const MAX_ID_LENGTH = 64

interface StoredLayout extends DriftAppearance {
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

type StorageVersion = typeof LEGACY_FORMAT | typeof APPEARANCE_FORMAT

interface CourseEnvelope<Course> {
  readonly version: StorageVersion
  readonly courses: readonly Course[]
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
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

function freezeItems<T extends object>(items: readonly T[]): readonly Readonly<T>[] {
  return Object.freeze(items.map(item => Object.freeze(item)))
}

function freezeLayer({ texturePaint, sceneryZones }: EnvironmentAppearance): EnvironmentAppearance {
  return Object.freeze({
    ...(texturePaint ? { texturePaint: freezeItems(texturePaint) } : {}),
    ...(sceneryZones ? { sceneryZones: freezeItems(sceneryZones) } : {}),
  })
}

function freezeCourse(course: SavedDriftCourse): SavedDriftCourse {
  const { layout } = course
  return Object.freeze({
    ...course,
    layout: Object.freeze({
      ...layout,
      points: freezeItems(layout.points),
      ...freezeLayer(layout),
      ...nestedAppearances(layout, freezeLayer),
      ...(layout.scenery ? { scenery: freezeItems(layout.scenery) } : {}),
      ...(layout.trees ? { trees: freezeItems(layout.trees) } : {}),
    }),
  })
}

function parseStoredLayout(layout: Record<string, unknown>, version: StorageVersion): Layout {
  if (version === APPEARANCE_FORMAT) return normalizedLayout(layout)
  const { points, laps, seconds, routeKind } = layout
  return normalizedLayout({ points, laps, seconds, routeKind })
}

function parseStoredCourse(value: unknown, version: StorageVersion): SavedDriftCourse {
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
  const layout = parseStoredLayout(value.layout, version)
  return freezeCourse({ id: value.id, name, revision: value.revision, layout })
}

function readEnvelope(raw: string): CourseEnvelope<unknown> {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new Error('Saved Drift course data is invalid.')
  }
  if (
    !record(value) ||
    (value.version !== LEGACY_FORMAT && value.version !== APPEARANCE_FORMAT) ||
    !Array.isArray(value.courses) ||
    value.courses.length > MAX_COURSES
  )
    throw new Error('Saved Drift course data is invalid.')
  return { version: value.version, courses: value.courses }
}

function parseEnvelope(raw: string | null | undefined): CourseEnvelope<SavedDriftCourse> {
  if (raw === null) return { version: LEGACY_FORMAT, courses: [] }
  if (raw === undefined || raw.length > MAX_TRACK_EXPORT_CHARS) throw new Error('Could not read saved Drift courses.')
  const envelope = readEnvelope(raw)
  if (envelope.version === LEGACY_FORMAT && raw.length > LEGACY_STORAGE_LENGTH) throw new Error('Could not read saved Drift courses.')
  const courses = envelope.courses.map(course => parseStoredCourse(course, envelope.version))
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const course of courses) {
    const name = course.name.toLowerCase()
    if (ids.has(course.id) || names.has(name)) throw new Error('Saved Drift course data is invalid.')
    ids.add(course.id)
    names.add(name)
  }
  return { version: envelope.version, courses }
}

/** Decode an exact legacy storage snapshot without rewriting it. */
export function decodeLegacyDriftCourses(raw: string): readonly SavedDriftCourse[] {
  return parseEnvelope(raw).courses
}

function storedLayout(layout: Layout): StoredLayout {
  return {
    points: layout.points.map(({ x, y }) => ({ x, y })),
    seconds: layout.seconds,
    laps: layout.laps,
    routeKind: layout.routeKind,
    ...driftAppearance(layout),
  }
}

function encode(courses: readonly SavedDriftCourse[], previousVersion: StorageVersion): string {
  const stored: readonly StoredCourse[] = courses.map((course) => ({ ...course, layout: storedLayout(course.layout) }))
  const decorated = courses.some(course => Object.keys(driftAppearance(course.layout)).length > 0)
  const version = decorated ? APPEARANCE_FORMAT : previousVersion
  const encoded = JSON.stringify({ version, courses: stored })
  return version === LEGACY_FORMAT && encoded.length > LEGACY_STORAGE_LENGTH
    ? JSON.stringify({ version: APPEARANCE_FORMAT, courses: stored })
    : encoded
}

function readCourses(storage: KeyValueStore, key: string): CourseEnvelope<SavedDriftCourse> {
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
  envelope: CourseEnvelope<SavedDriftCourse>,
  message: string,
): void {
  try {
    const raw = encode(envelope.courses, envelope.version)
    if (raw.length <= MAX_TRACK_EXPORT_CHARS && storage.set(key, raw)) return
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
    return Object.freeze(readCourses(this.storage, driftOwnerKey('adminDriftCourses', owner)).courses)
  }

  save(owner: string, input: SavedDriftCourse): SavedDriftCourse {
    const key = driftOwnerKey('adminDriftCourses', owner)
    const course = validateInput(input)
    const { courses, version } = readCourses(this.storage, key)
    const current = [...courses]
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
    const saved = Object.freeze({ ...course, revision: course.revision + 1 })
    if (existing) current[index] = saved
    else current.push(saved)
    writeCourses(this.storage, key, { version, courses: current }, 'Could not save Drift course on this device.')
    return saved
  }

  remove(owner: string, id: string, revision: number): void {
    const key = driftOwnerKey('adminDriftCourses', owner)
    if (!validId(id) || !Number.isSafeInteger(revision) || revision < 1)
      throw new TypeError('Invalid Drift course revision.')
    const { courses, version } = readCourses(this.storage, key)
    const current = [...courses]
    const index = current.findIndex((course) => course.id === id)
    const existing = current[index]
    if (!existing || existing.revision !== revision) {
      throw new Error('Drift course changed since it was loaded. Reload and try again.')
    }
    current.splice(index, 1)
    writeCourses(this.storage, key, { version, courses: current }, 'Could not remove Drift course from this device.')
  }
}
