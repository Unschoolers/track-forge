import { expect, it } from 'vitest'
import { decodeControls, MAX_REPLAY_TICKS, ReplayControls, replayRandom } from '../../src/verification/replayContract.js'
import { digest } from '../../src/tracks/trackBackup.js'
import type { ReplayOutcome, ReplaySetup } from '../../src/verification/replayContract.js'

const compiled = new URL('../../dist/apps/api/src/verification/replayVerification.js', import.meta.url).href
const engine = new URL('../../dist/apps/api/src/race-verifier.mjs', import.meta.url).href
const track = JSON.stringify({ format: 'trackforge-track', formatVersion: 1,
  track: { id: 'straight', name: 'Straight stage', routeKind: 'point-to-point', version: 8,
    points: Array.from({ length: 13 }, (_, i) => ({ x: i * 100, y: 0, surface: 'street' })),
    trees: [], terrain: { cellSize: 32, cells: [] } } })
const now = 1_800_000_000_000

it('records exact control transitions and rejects invalid or excessive input', () => {
  const recorder = new ReplayControls()
  recorder.append(0.123456789, 1, false)
  recorder.append(0.123456789, 1, false)
  recorder.append(0, 0, true, true)
  expect(recorder.snapshot()).toEqual([[2, 0.123456789, 1, 0, 0], [1, 0, 0, 1, 1]])
  expect(decodeControls(recorder.snapshot()).ticks).toBe(3)
  for (const bad of [[[1, 2, 1, 0, 0]], [[2, 0, 1, 0, 1]], [[MAX_REPLAY_TICKS + 1, 0, 1, 0, 0]], [[1, 0, NaN, 0, 0]], { time: 1 }]) {
    expect(() => decodeControls(bad)).toThrow()
  }
  const first = replayRandom(123), second = replayRandom(123)
  expect(Array.from({ length: 100 }, () => first.next())).toEqual(Array.from({ length: 100 }, () => second.next()))
})
it('runs real packaged physics twice and generates the same finish and ghost', async () => {
  const { createRaceProofSession, verifyRaceProof } = await import(compiled)
  const { simulateReplay } = await import(engine) as { simulateReplay(c: string, s: ReplaySetup, inputs: unknown): Promise<ReplayOutcome> }
  const session = await createRaceProofSession('111', digest('track'), digest(track), { car: 'blue', laps: 1 }, now)
  const simulated = await simulateReplay(track, session.setup, [[3600, 0, 1, 0, 0]])
  expect(simulated.finished).toBe(true)
  if (!simulated.finished) throw Error(simulated.reason)
  const encode = (controls: unknown) => JSON.stringify({ version: 1, sessionId: session.sessionId, controls })
  const proof = encode([[simulated.ticks, 0, 1, 0, 0]])
  const result = await verifyRaceProof(session, '111', track, proof, now + 60_000)
  expect(result.timeMicros).toBe(simulated.timeMicros)
  expect(result.frames).toEqual(simulated.frames)
  expect(result.category).toMatchObject({ build: 'stock', mode: 'time-trial', routeKind: 'point-to-point' })
  expect(await verifyRaceProof(session, '111', track, proof, now + 60_000)).toEqual(result)
  const split = encode([[1, 0, 1, 0, 0], [simulated.ticks - 1, 0, 1, 0, 0]])
  expect((await verifyRaceProof(session, '111', track, split, now + 60_000)).proofHash).toBe(result.proofHash)
  await expect(verifyRaceProof(session, '111', track, proof, now)).rejects.toThrow('elapsed server time')
  await expect(verifyRaceProof(session, '111', track, proof, NaN)).rejects.toThrow('session')
  await expect(verifyRaceProof(session, '111', track, JSON.stringify({ version: 1, sessionId: 'other', controls: [[1, 0, 1, 0, 0]] }), now + 60_000)).rejects.toThrow('session')
  await expect(verifyRaceProof(session, '111', track, JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[1, 0, 1, 0, 0]], time: 1 }), now + 60_000)).rejects.toThrow('envelope')
  await expect(verifyRaceProof(session, '222', track, proof, now + 60_000)).rejects.toThrow('session')
  await expect(verifyRaceProof(session, '111', `${track} `, proof, now + 60_000)).rejects.toThrow('revision')
  await expect(verifyRaceProof(session, '111', track, proof, session.expiresAt)).rejects.toThrow('expired')
  await expect(verifyRaceProof(session, '111', track, encode([[simulated.ticks + 1, 0, 1, 0, 0]]), now + 60_000)).rejects.toThrow('after finish')
  await expect(verifyRaceProof(session, '111', track, encode([[60, 0, 0, 0, 0]]), now + 60_000)).rejects.toThrow('before finish')
})

it('records only accepted manual recovery cuts at the pre-step time', async () => {
  const { simulateReplay } = await import(engine) as { simulateReplay(c: string, s: ReplaySetup, inputs: unknown): Promise<ReplayOutcome> }
  const setup: ReplaySetup = { car: 'blue', laps: 1, seed: 123 }
  const lead = [60, 0, 1, 0, 0]
  const reset = [1, 0, 1, 0, 1]
  const single = await simulateReplay(track, setup, [lead, reset, [3599, 0, 1, 0, 0]])
  const repeated = await simulateReplay(track, setup, [lead, reset,
    ...Array.from({ length: 20 }, () => [1, 0, 1, 0, 1]), [3579, 0, 1, 0, 0]])
  expect(single.finished).toBe(true)
  expect(repeated.finished).toBe(true)
  if (!single.finished || !repeated.finished) throw Error('Recovery regression stage did not finish.')
  expect(repeated.ticks).toBe(single.ticks)
  expect(repeated.timeMicros).toBe(single.timeMicros)
  expect(repeated.frames).toEqual(single.frames)
  const cuts = single.frames.filter(frame => frame.cut)
  expect(cuts).toHaveLength(1)
  expect(cuts[0]?.t).toBeCloseTo(60 / 60, 9)
  const resetIndex = single.frames.findIndex(frame => frame.cut)
  expect(single.frames[resetIndex - 1]?.t).toBeCloseTo(1 - 0.000001, 9)
})
