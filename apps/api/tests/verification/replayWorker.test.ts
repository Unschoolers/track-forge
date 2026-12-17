import { expect, it, vi } from 'vitest'
import { ReplayWorkerPool, type ReplayWorkerRequest, type VerifiedProof } from '../../src/verification/replayWorker.js'
import { MAX_REPLAY_BYTES } from '../../src/verification/replayContract.js'
import { digest } from '../../src/tracks/trackBackup.js'

const now = 1_800_000_000_000
const track = JSON.stringify({ format: 'trackforge-track', formatVersion: 1,
  track: { id: 'straight', name: 'Straight stage', routeKind: 'point-to-point', version: 8,
    points: Array.from({ length: 13 }, (_, i) => ({ x: i * 100, y: 0, surface: 'street' })),
    trees: [], terrain: { cellSize: 32, cells: [] } } })
const session = { sessionId: 'a'.repeat(36), userId: '111', trackId: digest('track'), revision: digest(track),
  physicsVersion: digest('physics'), issuedAt: now, expiresAt: now + 900_000, setup: { car: 'blue' as const, laps: 1, seed: 123 } }
const request: ReplayWorkerRequest = { session, userId: '111', content: track, raw: '{}', receivedAt: now + 60_000 }

it('bounds simultaneous replay work, releases rejected slots and refuses oversized input before starting a worker', async () => {
  const pending: Array<(error: Error) => void> = []
  const pool = new ReplayWorkerPool(() => new Promise<VerifiedProof>((_resolve, reject) => pending.push(reject)))
  const first = pool.verify(request)
  const second = pool.verify(request)
  await expect(pool.verify(request)).rejects.toMatchObject({ status: 429 })
  expect(pending).toHaveLength(2)
  await expect(pool.verify({ ...request, raw: 'x'.repeat(MAX_REPLAY_BYTES + 1) })).rejects.toMatchObject({ status: 413 })
  pending[0]?.(new Error('Worker failed'))
  await expect(first).rejects.toThrow('Worker failed')
  const third = pool.verify(request)
  expect(pending).toHaveLength(3)
  pending[1]?.(new Error('Second failed'))
  pending[2]?.(new Error('Third failed'))
  await expect(second).rejects.toThrow('Second failed')
  await expect(third).rejects.toThrow('Third failed')
})

it('runs the actual packaged verifier in an isolated worker and returns its authoritative result', async () => {
  const compiled = new URL('../../dist/apps/api/src/verification/replayVerification.js', import.meta.url).href
  const worker = new URL('../../dist/apps/api/src/verification/replayWorker.js', import.meta.url).href
  const engine = new URL('../../dist/apps/api/src/race-verifier.mjs', import.meta.url).href
  const { createRaceProofSession, verifyRaceProof } = await import(compiled)
  const { ReplayWorkerPool: CompiledPool } = await import(worker)
  const { simulateReplay } = await import(engine)
  const issued = await createRaceProofSession('111', digest('track'), digest(track), { car: 'blue', laps: 1 }, now)
  const simulated = await simulateReplay(track, issued.setup, [[3600, 0, 1, 0, 0]])
  if (!simulated.finished) throw new Error('Straight replay fixture did not finish.')
  const raw = JSON.stringify({ version: 1, sessionId: issued.sessionId, controls: [[simulated.ticks, 0, 1, 0, 0]] })
  const pool = new CompiledPool()
  const input = { ...request, session: issued, raw }
  const composition = new URL('../../dist/apps/api/src/verification/raceVerifier.js', import.meta.url).href
  const { raceVerifier } = await import(composition)
  vi.stubEnv('TRACKFORGE_VERIFIER_URL', '')
  vi.stubEnv('TRACKFORGE_VERIFIER_KEY', '')
  try {
    expect(await raceVerifier.verify(input)).toEqual(await verifyRaceProof(issued, '111', track, raw, input.receivedAt))
  } finally { vi.unstubAllEnvs() }
  expect(await pool.verify(input)).toEqual(await verifyRaceProof(issued, '111', track, raw, input.receivedAt))
  // A rejected proof must not leak state into the next legitimate job.
  const invalid = JSON.stringify({ version: 1, sessionId: issued.sessionId, controls: [[1, 0, 0, 0, 0]] })
  await expect(pool.verify({ ...input, raw: invalid })).rejects.toThrow('before finish')
  expect(await pool.verify(input)).toEqual(await verifyRaceProof(issued, '111', track, raw, input.receivedAt))
  await expect(pool.verify({ ...input, userId: '222' })).rejects.toThrow('race session')
  // Infrastructure failure retires the worker; the slot remains usable.
  const expected = await verifyRaceProof(issued, '111', track, raw, input.receivedAt)
  expect(await pool.verify(input)).toEqual(expected)

  // The same warm slot must serve a different account/session without carrying
  // the previous request's configuration, result or ghost state.
  const other = await createRaceProofSession('222', digest('other track'), digest(track), { car: 'red', laps: 1 }, now)
  const otherRun = await simulateReplay(track, other.setup, [[3600, 0, 1, 0, 0]])
  if (!otherRun.finished) throw new Error('Second replay fixture did not finish.')
  const otherRaw = JSON.stringify({ version: 1, sessionId: other.sessionId, controls: [[otherRun.ticks, 0, 1, 0, 0]] })
  const otherInput = { ...input, session: other, userId: '222', raw: otherRaw }
  const otherExpected = await verifyRaceProof(other, '222', track, otherRaw, input.receivedAt)
  expect(await pool.verify(otherInput)).toEqual(otherExpected)

  // Cross the 32-job recycling boundary, then saturate both real worker slots.
  for (let i = 0; i < 33; i++) {
    expect(await pool.verify(i % 2 === 0 ? input : otherInput)).toEqual(i % 2 === 0 ? expected : otherExpected)
  }
  const first = pool.verify(input)
  const second = pool.verify(otherInput)
  await expect(pool.verify(input)).rejects.toMatchObject({ status: 429 })
  expect(await Promise.all([first, second])).toEqual([expected, otherExpected])
}, 20_000)
