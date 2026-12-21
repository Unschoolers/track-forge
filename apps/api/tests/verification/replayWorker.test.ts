import { expect, it, vi } from 'vitest'
import type { ReplayWorkerRequest } from '../../src/verification/replayWorker.js'
import { digest } from '../../src/tracks/trackBackup.js'

const now = 1_800_000_000_000
const track = JSON.stringify({ format: 'trackforge-track', formatVersion: 1,
  track: { id: 'straight', name: 'Straight stage', routeKind: 'point-to-point', version: 8,
    points: Array.from({ length: 13 }, (_, i) => ({ x: i * 100, y: 0, surface: 'street' })),
    trees: [], terrain: { cellSize: 32, cells: [] } } })

it('matches the packaged verifier and preserves isolation across rejected proofs and different accounts', async () => {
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
  const input: ReplayWorkerRequest = { session: issued, userId: issued.userId, content: track, raw, receivedAt: now + 60_000 }
  const expected = await verifyRaceProof(issued, input.userId, track, raw, input.receivedAt)
  const composition = new URL('../../dist/apps/api/src/verification/raceVerifier.js', import.meta.url).href
  const { raceVerifier } = await import(composition)
  vi.stubEnv('TRACKFORGE_VERIFIER_URL', '')
  vi.stubEnv('TRACKFORGE_VERIFIER_KEY', '')
  try {
    expect(await raceVerifier.verify(input)).toEqual(expected)
  } finally { vi.unstubAllEnvs() }
  expect(await pool.verify(input)).toEqual(expected)
  await expect(pool.verify({ ...input, userId: '222' })).rejects.toThrow('race session')

  // A rejected proof must not leak state into the next legitimate job.
  const invalid = JSON.stringify({ version: 1, sessionId: issued.sessionId, controls: [[1, 0, 0, 0, 0]] })
  await expect(pool.verify({ ...input, raw: invalid })).rejects.toThrow('before finish')
  expect(await pool.verify(input)).toEqual(expected)

  // The same warm slot must serve a different account/session without carrying
  // the previous request's configuration, result or ghost state.
  const other = await createRaceProofSession('222', digest('other track'), digest(track), { car: 'red', laps: 1 }, now)
  const otherRun = await simulateReplay(track, other.setup, [[3600, 0, 1, 0, 0]])
  if (!otherRun.finished) throw new Error('Second replay fixture did not finish.')
  const otherRaw = JSON.stringify({ version: 1, sessionId: other.sessionId, controls: [[otherRun.ticks, 0, 1, 0, 0]] })
  const otherInput = { ...input, session: other, userId: '222', raw: otherRaw }
  const otherExpected = await verifyRaceProof(other, '222', track, otherRaw, input.receivedAt)
  const warm = pool.verify(otherInput)
  const concurrent = pool.verify(input)
  await expect(pool.verify(input)).rejects.toMatchObject({ status: 429 })
  expect(await Promise.all([warm, concurrent])).toEqual([otherExpected, expected])
}, 20_000)
