import { describe, expect, it } from 'vitest'
import type { KeyValueStore } from '@/application/ports/storage'
import { circuit, normalizeDriftLayout, type Layout, sprint } from '@/domain/race/driftLayouts'
import { PAINT_SAMPLES } from '@/domain/track/texturePaint'
import { BrowserDriftCourseRepository } from '@/infrastructure/storage/driftCourseRepository'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'

class MemoryStore implements KeyValueStore {
  readonly values = new Map<string, string>()
  failRead = false
  failWrite = false

  get(key: string): string | null {
    return this.values.get(key) ?? null
  }
  getChecked(key: string) {
    return this.failRead ? { ok: false as const } : { ok: true as const, value: this.get(key) }
  }
  set(key: string, value: string): boolean {
    if (this.failWrite) return false
    this.values.set(key, value)
    return true
  }
  remove(key: string): boolean {
    return this.values.delete(key)
  }
}

const course = (id: string, name: string, layout: Layout = sprint) => ({
  id,
  name,
  revision: 0,
  layout,
})

describe('BrowserDriftCourseRepository', () => {
  it('stores versioned owner-local coordinate-only layouts and advances revisions', () => {
    const storage = new MemoryStore()
    const repository = new BrowserDriftCourseRepository(storage)
    const saved = repository.save('admin-a', course('course-1', '  First   Course ', sprint))

    expect(saved).toMatchObject({
      id: 'course-1',
      name: 'First Course',
      revision: 1,
      layout: sprint,
    })
    expect(repository.list('admin-a')).toEqual([saved])
    expect(repository.list('admin-b')).toEqual([])
    const key = `${STORAGE_KEYS.adminDriftCourses}:admin-a`
    const envelope = JSON.parse(storage.get(key) ?? '') as {
      version: number
      courses: { layout: Record<string, unknown> }[]
    }
    expect(envelope.version).toBe(1)
    expect(envelope.courses[0]?.layout).toEqual({
      points: sprint.points.map(({ x, y }) => ({ x, y })),
      seconds: sprint.seconds,
      laps: sprint.laps,
      routeKind: sprint.routeKind,
    })

    const updated = repository.save('admin-a', {
      ...saved,
      revision: 1,
      name: 'Revised',
      layout: circuit,
    })
    expect(updated.revision).toBe(2)
    expect(repository.list('admin-a')).toEqual([updated])
  })

  it('round-trips legacy routes and routes outside the old lot together without changing saved coordinates', () => {
    const storage = new MemoryStore()
    const repository = new BrowserDriftCourseRepository(storage)
    const shortSprint = normalizeDriftLayout({ ...sprint, points: sprint.points.slice(0, 2) })
    const shortCircuit = normalizeDriftLayout({
      ...circuit, points: [{ x: 800, y: 150 }, { x: 1300, y: 900 }, { x: 300, y: 900 }], laps: 1,
    })
    const savedLegacy = repository.save('admin-a', course('legacy-course', 'Legacy', sprint))
    const savedSprint = repository.save('admin-a', course('short-sprint', 'Short Sprint', shortSprint))
    const savedCircuit = repository.save('admin-a', course('short-circuit', 'Short Circuit', shortCircuit))
    const outside = { ...circuit, points: circuit.points.map(point => ({ ...point, x: point.x - 4000, y: point.y + 3400 })) }
    const savedOutside = repository.save('admin-a', course('outside-course', 'Outer Circuit', outside))

    expect(repository.list('admin-a')).toEqual([savedLegacy, savedSprint, savedCircuit, savedOutside])
    expect(savedOutside.layout).toEqual(outside)
  })

  it('promotes coordinate-only libraries that cross the old storage limit', () => {
    const storage = new MemoryStore()
    const repository = new BrowserDriftCourseRepository(storage)
    const key = `${STORAGE_KEYS.adminDriftCourses}:admin-a`
    const points = Array.from({ length: 45 }, (_, i) => {
      const row = Math.floor(i / 9)
      const x = 200 + (row % 2 ? 8 - i % 9 : i % 9) * 145
      return { x: x + Math.PI, y: 130 + row * 205 + Math.E }
    })
    const layout = { ...sprint, points }
    const courses: { id: string; name: string; revision: number; layout: typeof layout }[] = []
    const encode = () => JSON.stringify({ version: 1, courses })
    while (encode().length <= 128_000) {
      const id = `large-${courses.length}`
      courses.push({ id, name: id, revision: 1, layout })
    }
    courses.pop()
    expect(courses.length).toBeLessThan(64)
    const before = encode()
    storage.set(key, before)
    expect(repository.list('admin-a')).toHaveLength(courses.length)
    expect(storage.get(key)).toEqual(before)
    const extra = course('extra-long-course', 'Another long course', normalizeDriftLayout(layout))
    const saved = repository.save('admin-a', extra)
    expect(storage.get(key)).toContain('"version":2')
    const updated = repository.list('admin-a')
    expect(updated).toHaveLength(courses.length + 1)
    expect(updated.at(-1)).toEqual(saved)
  })

  it('writes version 2 when artwork is saved and preserves earlier courses on the same key', () => {
    const storage = new MemoryStore()
    const repository = new BrowserDriftCourseRepository(storage)
    const key = `${STORAGE_KEYS.adminDriftCourses}:admin-a`
    const legacy = repository.save('admin-a', course('legacy', 'Legacy'))
    const layout: Layout = { ...circuit, environmentId: 'kids-room',
      cityscapeAppearance: { texturePaint: [{ x: -2, y: 3, data: 'C'.repeat(PAINT_SAMPLES) }] },
      kidsRoomAppearance: { sceneryZones: [{ x: -3, y: -1, kind: 'kids-toys', density: 85, seed: 16 }] },
      scenery: [{ x: -600, y: 80, kind: 'kids-teddy', variant: 2, facing: 'east' }],
    }
    const styled = repository.save('admin-a', course('styled', 'Styled', layout))
    expect(storage.get(key)).toContain('"version":2')
    expect(styled.layout).toEqual(layout)
    expect(repository.list('admin-a')).toEqual([legacy, styled])
    expect(Object.isFrozen(styled.layout.cityscapeAppearance?.texturePaint?.[0])).toBe(true)
    expect(Object.isFrozen(styled.layout.scenery?.[0])).toBe(true)
  })

  it('keeps the previous library intact when artwork exceeds the new storage budget', () => {
    const storage = new MemoryStore()
    const repository = new BrowserDriftCourseRepository(storage)
    const key = `${STORAGE_KEYS.adminDriftCourses}:admin-a`
    const legacy = repository.save('admin-a', course('legacy', 'Legacy'))
    const before = storage.get(key)
    const sceneryZones = Array.from({ length: 46_000 }, (_, x) => ({ x, y: 0, kind: 'forest' as const, density: 80, seed: 0 }))
    expect(() => repository.save('admin-a', course('styled', 'Styled', { ...sprint, sceneryZones }))).toThrow(/Could not save/u)
    expect(storage.get(key)).toEqual(before)
    expect(repository.list('admin-a')).toEqual([legacy])
  })

  it('ignores unknown version 1 fields and preserves damaged version 2 data without a rewrite', () => {
    const storage = new MemoryStore()
    const repository = new BrowserDriftCourseRepository(storage)
    const key = `${STORAGE_KEYS.adminDriftCourses}:admin-a`
    const stored = { ...course('legacy', 'Legacy'), revision: 1, layout: { ...sprint, trees: 'bad' } }
    const legacy = JSON.stringify({ version: 1, courses: [stored] })
    storage.set(key, legacy)
    expect(repository.list('admin-a')).toEqual([{ ...stored, layout: sprint }])
    expect(storage.get(key)).toBe(legacy)

    const damaged = JSON.stringify({ version: 2, courses: [stored] })
    storage.set(key, damaged)
    expect(() => repository.save('admin-a', course('extra', 'Extra'))).toThrow(/Invalid Drift course layout/u)
    expect(storage.get(key)).toBe(damaged)
  })

  it('rejects duplicate names and stale updates or removals without changing saved data', () => {
    const storage = new MemoryStore()
    const repository = new BrowserDriftCourseRepository(storage)
    const saved = repository.save('admin-a', course('course-1', 'First'))
    repository.save('admin-a', course('course-2', 'Second'))

    expect(() => repository.save('admin-a', course('course-3', ' first '))).toThrow(/already exists/u)
    expect(() => repository.save('admin-a', { ...saved, revision: 2 })).toThrow(/changed/u)
    expect(() => repository.remove('admin-a', saved.id, 2)).toThrow(/changed/u)
    expect(repository.list('admin-a')).toHaveLength(2)
    repository.remove('admin-a', saved.id, 1)
    expect(repository.list('admin-a').map((item) => item.id)).toEqual(['course-2'])
  })

  it('validates stored envelopes and does not write on unreadable or failed storage', () => {
    const storage = new MemoryStore()
    const repository = new BrowserDriftCourseRepository(storage)
    storage.failRead = true
    expect(() => repository.list('admin-a')).toThrow(/read/u)
    expect(() => repository.save('admin-a', course('course-1', 'First'))).toThrow(/read/u)
    expect(storage.values.size).toBe(0)
    storage.failRead = false
    storage.failWrite = true
    expect(() => repository.save('admin-a', course('course-1', 'First'))).toThrow(/save/u)
    expect(storage.values.size).toBe(0)
    storage.failWrite = false
    expect(() => repository.remove('admin-a', 'course-1', 1)).toThrow(/changed/u)

    storage.values.set(`${STORAGE_KEYS.adminDriftCourses}:admin-a`, JSON.stringify({ version: 3, courses: [] }))
    expect(() => repository.list('admin-a')).toThrow(/invalid/u)
  })

  it('rejects invalid identities, layouts, and revisions', () => {
    const repository = new BrowserDriftCourseRepository(new MemoryStore())
    expect(() => repository.list(' ')).toThrow(/owner/u)
    expect(() => repository.save('admin-a', course('../course', 'First'))).toThrow(/course/u)
    expect(() =>
      repository.save('admin-a', {
        ...course('course-1', 'First'),
        layout: { ...sprint, seconds: 0 },
      }),
    ).toThrow(/layout/u)
    expect(() => repository.remove('admin-a', 'course-1', 0)).toThrow(/revision/u)
  })
})
