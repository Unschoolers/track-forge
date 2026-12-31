import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { DEFAULT_DRIFT_BUILD } from '@/domain/race/driftBuild'
import { createDriftCupPrivateDraft } from '@/domain/race/driftCupPrivateDraft'
import { readDriftCupStudioFile, validateDriftCupCalibration } from '@/domain/race/driftCupCalibrationReport'
import { driftLineCourseKey, replayDriftLine } from '@/domain/race/driftLineEvidence'
import { previewDriftCalibration } from '@/domain/race/driftLinePreview'
import { normalizeDriftLayout, sprint } from '@/domain/race/driftLayouts'
import { buildDriftLineCalibrationReport } from '../../qa/optimization/driftLineCalibrationReport'
import { driftReferenceCourseFingerprint, driftReferencePresets } from '../../qa/optimization/driftReferenceReport'
import { requireFixture } from '../fixtures/requireFixture'

const report = buildDriftLineCalibrationReport([requireFixture(driftReferencePresets[0])], {
  car: 'blue', build: DEFAULT_DRIFT_BUILD, budget: 8, revision: 'test',
})
const course = requireFixture(report.courses[0])
const witness = requireFixture(course.manual.best)

describe('Drift line calibration preflight', () => {
  it('uses the same course payload as the archived reference tool', () => {
    const layout = normalizeDriftLayout(sprint)
    expect(createHash('sha256').update(driftLineCourseKey(layout)).digest('hex')).toBe(driftReferenceCourseFingerprint(layout))
    const reversed = { ...layout, points: [...layout.points].reverse() }
    expect(driftLineCourseKey(reversed)).not.toBe(driftLineCourseKey(layout))
    expect(driftLineCourseKey({ ...layout, seconds: layout.seconds + 1 })).not.toBe(driftLineCourseKey(layout))
  })

  it('replays the exact witness and all perturbations on import', () => {
    expect(replayDriftLine(course.layout, report.car, report.build, 'manual', witness.inputs)).toEqual({
      points: witness.points, finishTicks: witness.finishTicks, gates: witness.gates,
    })
    expect(validateDriftCupCalibration(report)).toEqual(report)
    const draft = createDriftCupPrivateDraft('Drift Masters', report, [course])
    expect(readDriftCupStudioFile(JSON.stringify(draft))).toEqual({ title: 'Drift Masters', calibration: report })
  })

  it('normalizes tiny cross-engine fractional drift and rejects material or malformed differences', () => {
    function imported(finishTicks: unknown) {
      const manual = { ...course.manual, best: { ...witness, finishTicks } }
      return validateDriftCupCalibration({ ...report, courses: [{ ...course, manual }] })
    }
    expect(imported(witness.finishTicks + 3e-12)).toEqual(report)
    for (const value of [witness.finishTicks + 1e-6, String(witness.finishTicks), NaN])
      expect(() => imported(value)).toThrow('witness')
  })

  it('reports replay progress for each checked pedal mode', () => {
    const events: string[] = []
    readDriftCupStudioFile(JSON.stringify(report), (names, index, step) => events.push(`${names[index]}/${step}`))
    expect(events).toEqual([`${course.name}/manual`, `${course.name}/auto`])
  })

  it('derives preview paths from the solver rather than uploaded coordinates', () => {
    const preview = requireFixture(previewDriftCalibration(report)[0])
    expect(preview.manual.length).toBeGreaterThan(2)
    expect(preview.manual.length).toBeLessThanOrEqual(242)
    expect(preview.center.length).toBeGreaterThan(2)
    expect(preview.id).toBe(course.id)
  })

  it('rejects counterfeit scores and holdout evidence', () => {
    const counterfeit = { ...course, manual: { ...course.manual, best: { ...witness, points: witness.points + 1 } } }
    expect(() => validateDriftCupCalibration({ ...report, courses: [counterfeit] })).toThrow('witness')
    const holdout = requireFixture(course.manual.holdout)
    const altered = { ...course, manual: { ...course.manual, holdout: { ...holdout, mean: holdout.mean + 1 } } }
    expect(() => validateDriftCupCalibration({ ...report, courses: [altered] })).toThrow('holdout')
  })

  it('rejects changed course geometry, featured car, build and illegal input', () => {
    const changed = { ...course, layout: { ...course.layout, seconds: course.layout.seconds + 1 } }
    expect(() => validateDriftCupCalibration({ ...report, courses: [changed] })).toThrow('geometry')
    expect(() => validateDriftCupCalibration({ ...report, car: 'yellow' })).toThrow('witness')
    const build = { ...report.build, steering: 4 }
    expect(() => validateDriftCupCalibration({ ...report, build })).toThrow('witness')
    expect(replayDriftLine(course.layout, report.car, report.build, 'auto', [[0, 0, false]])).toBeNull()
    expect(replayDriftLine(course.layout, report.car, report.build, 'manual', [[2, 1, false]])).toBeNull()
  })

  it('rejects unvalidated rounds and duplicate rounds in a private export', () => {
    expect(() => createDriftCupPrivateDraft('Cup', report, [])).toThrow()
    expect(() => createDriftCupPrivateDraft('Cup', report, [course, course])).toThrow()
    expect(() => createDriftCupPrivateDraft('Cup', report, [{ ...course }])).toThrow()
  })
})
