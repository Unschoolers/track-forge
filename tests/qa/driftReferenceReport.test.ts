import { describe, expect, it } from 'vitest'
import { circuit, sprint } from '@/domain/race/driftLayouts'
import {
  buildDriftReferenceReport, driftReferenceCourseFingerprint, readDriftReferenceInput,
} from '../../qa/optimization/driftReferenceReport'

describe('offline Drift reference inputs', () => {
  it('normalizes raw Drift layouts through the domain reader', () => {
    const points = sprint.points.map(({ x, y }) => ({ x, y }))
    expect(readDriftReferenceInput(JSON.stringify({ ...sprint, points }))).toEqual([
      { id: 'custom', name: 'Custom Drift course', layout: sprint },
    ])
    expect(() => readDriftReferenceInput(JSON.stringify({ ...sprint, laps: 2 }))).toThrow('Invalid drift lap count')
  })

  it.each([1, 2])('loads the existing saved collection envelope v%i', version => {
    const layout = version === 1 ? sprint : { ...sprint, environmentId: 'desert' }
    const course = { id: 's-curve', name: 'S-curve', revision: 7, layout }
    const raw = JSON.stringify({ version, courses: [course] })
    expect(readDriftReferenceInput(raw)).toEqual([course])
  })

  it('rejects unsupported collections and does not replace an empty collection with the presets', () => {
    expect(() => readDriftReferenceInput('{"version":3,"courses":[]}')).toThrow('Saved Drift course data is invalid.')
    expect(() => readDriftReferenceInput('{"version":2,"courses":[]}')).toThrow('saved Drift collection is empty')
  })
})

describe('Drift reference course fingerprint', () => {
  it('changes with direction, geometry, lap count and deadline while ignoring decorations', () => {
    const original = driftReferenceCourseFingerprint(circuit)
    expect(driftReferenceCourseFingerprint({ ...circuit, environmentId: 'desert' })).toBe(original)
    for (const changed of [
      { ...circuit, points: [...circuit.points].reverse() },
      { ...circuit, points: circuit.points.map(point => ({ ...point, x: point.x + 1 })) },
      { ...circuit, laps: circuit.laps + 1 },
      { ...circuit, seconds: circuit.seconds + 1 },
      { ...circuit, routeKind: sprint.routeKind },
    ]) {
      expect(driftReferenceCourseFingerprint(changed)).not.toBe(original)
    }
  })
})

it('records reproducible course and vehicle results with the engine revision', () => {
  const course = { id: 'short', name: 'Short straight', revision: 2, layout: { ...sprint, points: sprint.points.slice(0, 2) } }
  const report = buildDriftReferenceReport([course], 'test-revision')
  expect(report).toMatchObject({
    revision: 'test-revision',
    minProfiles: 3,
    courses: [{
      id: 'short', revision: 2, fingerprint: driftReferenceCourseFingerprint(course.layout),
      cars: ['blue', 'red', 'green', 'yellow'].map(car => ({ car, reference: null, counts: { eligible: 0 } })),
    }],
  })
  expect(buildDriftReferenceReport([course], 'test-revision')).toEqual(report)
})
