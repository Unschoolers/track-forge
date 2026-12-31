import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { checkRaceLine, type RaceLineJob } from '@/application/calibration/checkRaceLines'
import type { CupLineWitness } from '@/application/calibration/mixedLineSearch'
import { driftTrack, sprint } from '@/domain/race/driftLayouts'
import { mixedCupBreakdown } from '@/domain/race/mixedCup'
import { ReplayControls, type ReplaySetup } from '@/domain/race/replayContract'
import { encodeTrackFile } from '@/domain/track/trackFile'
import { simulateCupDriftReplay, simulateReplay } from '../../apps/api/validation/race-verifier'
import { prepareCupCourse } from '../../apps/api/validation/track-validator'
import { splitStage } from '../fixtures/splitStage'

const roundSettings = [
  { laps: 1, lighting: 'day', weather: 'clear' },
  { laps: 1, lighting: 'day', weather: 'clear' },
] as const
const attemptId = '00000000-0000-4000-8000-000000000000'
const revision = 'a'.repeat(64)
const mixed = { driftSeconds: sprint.seconds }
const race = encodeTrackFile(splitStage())
const drift = encodeTrackFile(driftTrack(sprint))

async function optimize(job: RaceLineJob) {
  const lines: CupLineWitness[] = []
  await checkRaceLine(job, message => {
    if (message.kind === 'done' && message.best) lines.push(message.best)
  })
  const line = lines[0]
  if (!line) throw new Error(`Optimizer did not find a calibration line for round ${job.index + 1}.`)
  return line
}

async function reference(content: string, index: number) {
  const job: RaceLineJob = { car: 'blue', content, index, roundSettings, mixed: content === drift ? mixed : { driftSeconds: null } }
  const line = await optimize(job)
  expect(await optimize(job)).toEqual(line)

  const trackId = `official-event-${createHash('sha256').update(content).digest('hex')}`
  const frozen = await prepareCupCourse(content, trackId)
  if (!frozen.valid) throw new Error(frozen.reason)
  const setup: ReplaySetup = { car: job.car, laps: 1, seed: 42, cup: { attemptId, revision, roundIndex: index,
    lighting: 'day', weather: 'clear', ...(content === drift ? mixed : {}) } }
  const controls = new ReplayControls()
  for (const { steering, throttle, braking } of line.inputs) controls.append(steering, throttle, braking)
  return { line, setup, content: frozen.content, tape: controls.snapshot() }
}

it('replays both optimizer references against the exact frozen mixed Cup courses', async () => {
  const raceRef = await reference(race, 0)
  const driftRef = await reference(drift, 1)
  const raceResult = await simulateReplay(raceRef.content, raceRef.setup, raceRef.tape)
  const driftResult = simulateCupDriftReplay(driftRef.content, driftRef.setup, driftRef.tape)
  expect(raceResult).toMatchObject({ finished: true, ticks: raceRef.line.inputs.length, timeMicros: raceRef.line.timeMicros })
  expect(driftResult).toMatchObject({ finished: true, ticks: driftRef.line.inputs.length,
    timeMicros: driftRef.line.timeMicros, driftPoints: driftRef.line.driftPoints })
  if (!raceResult.finished || !driftResult.finished || !driftResult.driftPoints)
    throw new Error('Both replays must finish with a positive Drift calibration.')

  const calibration = { ...mixed, raceMicros: raceResult.timeMicros, driftPoints: driftResult.driftPoints }
  expect(mixedCupBreakdown(calibration, raceRef.line.timeMicros, driftResult.driftPoints))
    .toEqual({ race: 500_000, drift: 500_000, points: 1_000_000 })
  expect(await simulateReplay(raceRef.content, { ...raceRef.setup, seed: 83 }, raceRef.tape)).toEqual(raceResult)
  expect(simulateCupDriftReplay(driftRef.content, { ...driftRef.setup, seed: 83 }, driftRef.tape)).toEqual(driftResult)
  expect(simulateCupDriftReplay(driftRef.content, driftRef.setup, [...driftRef.tape, [1, 0, 0, 0, 0]]))
    .toEqual({ finished: false, reason: 'Drift replay contains controls after finish.' })
}, 15_000)

it('replays Drift first and Race second without changing either reference', async () => {
  const driftRef = await reference(drift, 0)
  const raceRef = await reference(race, 1)
  expect(simulateCupDriftReplay(driftRef.content, driftRef.setup, driftRef.tape))
    .toMatchObject({ finished: true, driftPoints: driftRef.line.driftPoints, timeMicros: driftRef.line.timeMicros })
  expect(await simulateReplay(raceRef.content, raceRef.setup, raceRef.tape))
    .toMatchObject({ finished: true, timeMicros: raceRef.line.timeMicros })
}, 15_000)
