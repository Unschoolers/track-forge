// @vitest-environment node
import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { discoverRaceLine } from '@/application/calibration/raceLineSearch'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import { createTrackSigningKey, serializeSignedTrack } from '@/application/library/trackSignature'
import { asTrackId, type Track } from '@/domain/model'
import { MAX_CUP_ROUNDS } from '@/domain/race/cupLineup'
import { freezeCupCourse } from '@/domain/race/remoteCupCourse'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TRACK_EXPORT_FORMAT, trackExportFormatVersion } from '@/domain/track/trackCodec'
import { simulateReplay } from '../../apps/api/validation/race-verifier'
import { buildRaceLineReport, type RaceLineOptions, type RaceLineProgress } from '../../qa/optimization/raceLineReport'

type Search = NonNullable<Parameters<typeof buildRaceLineReport>[2]>['search']

const starter = createStarterTrack(asTrackId('race-line-report'), 1)
const stage: Track = {
  ...starter, name: 'Straight stage', routeKind: 'point-to-point',
  points: Array.from({ length: 10 }, (_, i) => ({
    x: i * 160, y: 0, surface: 'street', curve: 'smooth', tension: 0.5, id: `stage-${i}`,
  })),
}
const options: RaceLineOptions = { revision: 'test-revision', laps: 1, car: 'blue', goal: 'best', budget: 3 }
const exportBytes = (track: Track) => Buffer.from(JSON.stringify({
  format: TRACK_EXPORT_FORMAT, formatVersion: trackExportFormatVersion(track), track,
}))
const digest = (input: Uint8Array | string) => createHash('sha256').update(input).digest('hex')

it('uses the full budget and exact frozen digests, replaying raw controls before reporting each complete round', async () => {
  const signed = Buffer.from(await serializeSignedTrack(stage, createTrackSigningKey))
  const unsigned = exportBytes({ ...stage, name: 'Unsigned stage' })
  const onProgress = vi.fn<(progress: RaceLineProgress) => void>()
  const replay = vi.fn(simulateReplay)
  const report = await buildRaceLineReport([signed, unsigned], { ...options, onProgress }, { search: discoverRaceLine, replay })
  expect(report).toMatchObject({ version: 1, evidence: 'offline-cup-replay', revision: options.revision, build: 'stock', lighting: 'day', weather: 'clear' })
  expect(report.courses).toHaveLength(2)
  for (const [index, input] of [signed, unsigned].entries()) {
    const course = report.courses[index]
    const parsed = await parseSharedTrackImport(input.toString('utf8'))
    if (!course?.best || !parsed.ok) throw new Error('Expected clean line on stage')
    const trackId = `official-event-${digest(input)}`
    const frozen = JSON.stringify(encodeStoredCourse(freezeCupCourse(parsed.track, trackId)))
    expect(course).toMatchObject({ trackId, sourceDigest: digest(input), courseDigest: digest(frozen), attempts: options.budget })
    expect(course.convergence).toHaveLength(options.budget)
    expect(course.convergence.at(-1)).toEqual(course.best.timeMicros)
    expect(course.best.inputs.length).toBeGreaterThan(0)
    expect(course.seedMicros).toBeGreaterThanOrEqual(course.best.timeMicros)
    expect(course).not.toHaveProperty('content')
    expect(course).not.toHaveProperty('track')
    expect(replay).toHaveBeenNthCalledWith(index + 1, frozen, expect.objectContaining({
      car: options.car, laps: options.laps, cup: expect.objectContaining({ revision: digest(frozen), roundIndex: index, weather: 'clear', lighting: 'day' }),
    }), expect.any(Array))
  }
  const progress = onProgress.mock.calls.map(([event]) => event)
  expect(progress.map(event => event.phase)).toEqual(['search', 'search', 'search', 'verify', 'complete', 'search', 'search', 'search', 'verify', 'complete'])
  expect(progress.filter(event => event.phase !== 'complete').every(event => event.roundPercent < 100 && event.overallPercent < 100)).toBe(true)
  expect(progress.filter(event => event.phase === 'complete').map(event => event.overallPercent)).toEqual([50, 100])
})

it('reports first verified finish with actual attempts rather than claiming the full budget ran', async () => {
  const events: RaceLineProgress[] = []
  const report = await buildRaceLineReport([exportBytes(stage)], {
    ...options, goal: 'finish', budget: 96, onProgress: event => events.push(event),
  })
  expect(report.courses[0]).toMatchObject({ attempts: 1, convergence: [expect.any(Number)] })
  expect(events).toMatchObject([
    { phase: 'search', attempts: 1, roundPercent: 1, overallPercent: 1 },
    { phase: 'verify', attempts: 1, roundPercent: 1, overallPercent: 1 },
    { phase: 'complete', attempts: 1, roundPercent: 100, overallPercent: 100 },
  ])
})

it('fails closed on replay mismatch instead of reporting a verified finish', async () => {
  const events: RaceLineProgress[] = []
  const replay: typeof simulateReplay = async () => ({
    finished: true, timeMicros: 1, ticks: 1, frames: [], routeKind: 'point-to-point', direction: 'forward',
  })
  await expect(buildRaceLineReport([exportBytes(stage)], { ...options, onProgress: event => events.push(event) },
    { search: discoverRaceLine, replay })).rejects.toThrow('failed independent Cup replay')
  expect(events.at(-1)?.phase).toBe('verify')
  expect(events.every(event => event.overallPercent < 100)).toBe(true)
})

it('rejects a winning trace containing a trailing tick after the actual finish', async () => {
  const search: Search = (track, car, laps, budget, observer) => {
    const result = discoverRaceLine(track, car, laps, budget, observer)
    if (!result.best) throw new Error('Expected test stage to finish')
    return { ...result, best: { ...result.best, inputs: [...result.best.inputs, { steering: 0, throttle: 0, braking: false }] } }
  }
  await expect(buildRaceLineReport([exportBytes(stage)], options, { search, replay: simulateReplay }))
    .rejects.toThrow('failed independent Cup replay')
})

it('keeps an exhausted round without a clean finish null and never replays an absent witness', async () => {
  const replay = vi.fn(simulateReplay)
  const search: Search = (_track, _car, _laps, budget, observer) => {
    const convergence = Array.from({ length: budget }, (_, index) => {
      observer?.onAttempt(index + 1, null)
      return null
    })
    return { work: { simulatedTicks: 0, reusedTicks: 0, duplicateAttempts: 0 }, attempts: budget, convergence, seedMicros: null, best: null }
  }
  const report = await buildRaceLineReport([exportBytes(stage)], options, { search, replay })
  expect(report.courses[0]).toMatchObject({ attempts: 3, best: null, seedMicros: null, convergence: [null, null, null] })
  expect(replay).not.toHaveBeenCalled()
})

it('rejects invalid scopes, duplicate source revisions and malformed or tampered imports before search', async () => {
  const bytes = exportBytes(stage)
  const search = vi.fn(discoverRaceLine)
  const dependencies = { search, replay: simulateReplay }
  await expect(buildRaceLineReport([], options, dependencies)).rejects.toThrow('Select 1')
  await expect(buildRaceLineReport(Array.from({ length: MAX_CUP_ROUNDS + 1 }, () => bytes), options, dependencies)).rejects.toThrow('Select 1')
  await expect(buildRaceLineReport([bytes], { ...options, laps: 6 }, dependencies)).rejects.toThrow('laps')
  await expect(buildRaceLineReport([bytes], { ...options, budget: 0 }, dependencies)).rejects.toThrow('budget')
  await expect(buildRaceLineReport([bytes, bytes], options, dependencies)).rejects.toThrow('distinct')
  await expect(buildRaceLineReport([Buffer.from('not json')], options, dependencies)).rejects.toThrow('Invalid track JSON')
  const signed = await serializeSignedTrack(stage, createTrackSigningKey)
  await expect(buildRaceLineReport([Buffer.from(signed.replace(stage.name, 'Tampered stage'))], options, dependencies)).rejects.toThrow('Invalid track signature')
  expect(search).not.toHaveBeenCalled()
})
