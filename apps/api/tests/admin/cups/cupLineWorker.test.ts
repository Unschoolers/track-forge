import { expect, it } from 'vitest'
import { sprint, driftTrack } from '../../../../../src/domain/race/driftLayouts.js'
import { encodeTrackFile } from '../../../../../src/domain/track/trackFile.js'
import { splitStage } from '../../../../../tests/fixtures/splitStage.js'
import { searchCupLineBatch } from '../../../../../src/application/calibration/mixedLineSearch.js'
import type { runLineWorker } from '../../../src/admin/cups/cupLineWorker.js'

const compiled = new URL('../../../dist/apps/api/src/admin/cups/cupLineWorker.js', import.meta.url).href
const settings = { laps: 1, lighting: 'day', weather: 'clear' } as const
const tracks = [splitStage(), driftTrack(sprint)]

it.each([0, 1])('matches the uninterrupted search after a packaged worker restart for round %i', async round => {
  const { runLineWorker: run }: { runLineWorker: typeof runLineWorker } = await import(compiled)
  const track = tracks[round]
  const car = 'blue'
  const scope = { track, car, settings, index: round, driftSeconds: round === 1 ? sprint.seconds : null } as const
  const work = { content: encodeTrackFile(track), round, car, roundSettings: [settings, settings],
    driftSeconds: scope.driftSeconds ?? undefined, exportBest: false, checkpoint: undefined } as const
  const first = await run(work)
  if (first.kind !== 'batch') throw new Error('Missing first batch.')
  const next = await run({ ...work, checkpoint: first.checkpoint })
  if (next.kind !== 'batch') throw new Error('Missing second batch.')
  expect(next.progress.completed).toBeGreaterThan(first.progress.completed)
  const baseline = searchCupLineBatch(scope, next.progress.completed)
  expect(next.progress).toMatchObject({ quality: baseline.quality, convergence: baseline.convergence,
    best: baseline.best?.driftPoints ?? baseline.best?.timeMicros ?? null })
  await expect(run({ ...work, checkpoint: next.checkpoint, exportBest: true })).rejects.toThrow('incomplete')
  await expect(run({ ...work, checkpoint: '{}' })).rejects.toThrow('Invalid compressed cloud content')
}, 40_000)
