// @vitest-environment node
import { expect, it } from 'vitest'
import {
  createDriftBuild, DEFAULT_DRIFT_BUILD, DRIFT_ATTRIBUTES, DRIFT_BUDGET, DRIFT_MAX, DRIFT_MIN, type DriftBuild,
} from '@/domain/race/driftBuild'
import { enumerateDriftBuilds, sampleDriftBuilds } from '../../qa/lanes/driftBuildSearch'

const LEGAL_BUILD_COUNT = 4_005
const buildKey = (build: DriftBuild) => DRIFT_ATTRIBUTES.map(attribute => build[attribute]).join('/')
const spent = (build: DriftBuild) => DRIFT_ATTRIBUTES.reduce((sum, attribute) => sum + build[attribute], 0)

it('enumerates exactly 4,005 distinct legal builds, including unspent points', () => {
  const builds = enumerateDriftBuilds()
  expect(builds).toHaveLength(LEGAL_BUILD_COUNT)
  expect(new Set(builds.map(buildKey)).size).toBe(LEGAL_BUILD_COUNT)
  expect(() => builds.forEach(createDriftBuild)).not.toThrow()
  expect(new Set(builds.map(spent))).toEqual(new Set(Array.from(
    { length: DRIFT_BUDGET - DRIFT_ATTRIBUTES.length * DRIFT_MIN + 1 },
    (_, index) => DRIFT_ATTRIBUTES.length * DRIFT_MIN + index,
  )))
})

it('starts with stock and extends the same sample as the requested count grows', () => {
  const sample = sampleDriftBuilds(256)
  expect(sample[0]).toEqual(DEFAULT_DRIFT_BUILD)
  expect(new Set(sample.map(buildKey)).size).toBe(256)
  for (const count of [1, 8, 128, 256]) {
    expect(sampleDriftBuilds(count)).toEqual(sample.slice(0, count))
  }
})

it('covers point values on every axis and samples both full and unspent budgets', () => {
  const sample = sampleDriftBuilds(256)
  const partial = sample.slice(0, 128)
  const possiblePoints = Array.from({ length: DRIFT_MAX - DRIFT_MIN + 1 }, (_, index) => index + DRIFT_MIN)
  for (const attribute of DRIFT_ATTRIBUTES) {
    expect(new Set(partial.map(build => build[attribute])).size).toBeGreaterThanOrEqual(7)
    expect(new Set(sample.map(build => build[attribute]))).toEqual(new Set(possiblePoints))
  }
  expect(partial.filter(build => spent(build) === DRIFT_BUDGET).length).toBeGreaterThanOrEqual(32)
  expect(partial.filter(build => spent(build) < DRIFT_BUDGET).length).toBeGreaterThanOrEqual(32)
})

it('can sample the entire build space', () => {
  const sample = sampleDriftBuilds(LEGAL_BUILD_COUNT)
  expect(sample).toHaveLength(LEGAL_BUILD_COUNT)
  expect(new Set(sample.map(buildKey))).toEqual(new Set(enumerateDriftBuilds().map(buildKey)))
  expect(sampleDriftBuilds(1_024)).toEqual(sample.slice(0, 1_024))
})

it.each([0, -1, 1.5, NaN, Infinity, LEGAL_BUILD_COUNT + 1])('rejects an invalid sample count of %s', count => {
  expect(() => sampleDriftBuilds(count)).toThrow(RangeError)
})
