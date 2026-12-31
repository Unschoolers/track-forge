import { expect, it, vi } from 'vitest'
import { driftBestTargets, withDriftBests } from '@/application/race/driftBests'
import { DEFAULT_DRIFT_BUILD, DEFAULT_DRIFT_BUILDS, DRIFT_ATTRIBUTES } from '@/domain/race/driftBuild'
import { circuit, sprint } from '@/domain/race/driftLayouts'
import { CAR_IDS } from '@/domain/model'

const course = { id: 'loop', name: 'Loop', revision: 1, layout: circuit }
const selected = { layout: circuit, course }

it('tracks the route and rules independently of the saved name or write revision', () => {
  const blue = driftBestTargets(selected, {})('blue')
  const renamed = { ...course, revision: 3, name: 'The loop' }
  expect(driftBestTargets({ ...selected, course: renamed }, {})('blue')).toEqual(blue)
  expect(driftBestTargets({ layout: circuit }, {})('blue')).not.toEqual(blue)
  expect(driftBestTargets({ ...selected, course: { ...course, id: 'copy' } }, {})('blue')).not.toEqual(blue)

  for (const layout of [
    { ...circuit, seconds: circuit.seconds + 1 },
    { ...circuit, laps: 1 },
    { ...circuit, routeKind: sprint.routeKind },
    { ...circuit, points: [...circuit.points].reverse() },
    { ...circuit, points: circuit.points.map((p, i) => i === 0 ? { ...p, x: p.x + 1 } : p) },
  ]) {
    expect(driftBestTargets({ layout, course: { ...course, layout } }, {})('blue')).not.toEqual(blue)
  }
})

it('keeps existing records through purely visual edits, including trees and props', () => {
  const layout = { ...circuit, environmentId: 'desert', trees: [{ x: 5, y: -30 }],
    scenery: [{ kind: 'desert-cactus', x: 50, y: 10 }] } as const
  const decorated = { layout, course: { ...course, layout, revision: 2 } }
  for (const car of CAR_IDS) {
    expect(driftBestTargets(decorated, {})(car)).toEqual(driftBestTargets(selected, {})(car))
  }
})

it('uses only the selected car and its four Drift settings for a given route', () => {
  const stock = driftBestTargets(selected, {})
  expect(new Set(CAR_IDS.map(car => stock(car).key)).size).toBe(CAR_IDS.length)
  expect(driftBestTargets(selected, { driftBuilds: DEFAULT_DRIFT_BUILDS })('blue')).toEqual(stock('blue'))
  for (const attribute of DRIFT_ATTRIBUTES) {
    const blue = { ...DEFAULT_DRIFT_BUILD, [attribute]: DEFAULT_DRIFT_BUILD[attribute] - 1 }
    const tuned = driftBestTargets(selected, { driftBuilds: { ...DEFAULT_DRIFT_BUILDS, blue } })
    expect(tuned('blue')).not.toEqual(stock('blue'))
    expect(tuned('red')).toEqual(stock('red'))
  }
})

it('isolates a failed read to its car and never reads from an editor test drive', () => {
  const target = driftBestTargets(selected, {})
  const best = { score: 42, elapsed: 19 }
  const blue = target('blue').key
  const yellow = target('yellow').key
  const load = vi.fn((_owner: string, { key }: { key: string }) => {
    if (key === blue) throw new Error('unavailable')
    return key === yellow ? best : null
  })
  const store = { load, record: vi.fn() }
  const overlay = { ...selected, type: 'drift' } as const
  expect(withDriftBests(overlay, 'driver', {}, store)).toBe(overlay)
  expect(load).not.toHaveBeenCalled()
  const solo = withDriftBests({ ...overlay, solo: true }, 'driver', {}, store)
  expect(solo.bests).toEqual({ blue: null, yellow: best })
  expect(load).toHaveBeenCalledTimes(CAR_IDS.length)
})
