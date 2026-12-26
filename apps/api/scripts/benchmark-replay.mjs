import { performance } from 'node:perf_hooks'
import { createRaceProofSession, verifyRaceProof } from '../dist/apps/api/src/verification/replayVerification.js'
import { ReplayWorkerPool } from '../dist/apps/api/src/verification/replayWorker.js'
import { digest } from '../dist/apps/api/src/tracks/trackBackup.js'
import { simulateReplay } from '../dist/apps/api/src/race-verifier.mjs'
import { MAX_REPLAY_TICKS } from '../dist/apps/api/src/verification/replayContract.js'

const cars = ['blue', 'red', 'green', 'yellow']
const surfaces = ['street', 'dirt', 'ice']
const samples = 5
const concurrentBatches = 10
const budgetMs = 100
const now = 1_800_000_000_000

function straightStage(surface, pointCount = 13, terrainCells = []) {
  return JSON.stringify({ format: 'trackforge-track', formatVersion: 1,
    track: { id: 'straight', name: 'Straight stage', routeKind: 'point-to-point', version: 8,
      points: Array.from({ length: pointCount }, (_, i) => ({ x: i * 100, y: 0, surface: typeof surface === 'string' ? surface : surface[i % surface.length] })),
      trees: [], terrain: { cellSize: 32, cells: terrainCells } } })
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const percentile = p => sorted[Math.ceil(p * sorted.length) - 1]
  return { count: sorted.length, p50: percentile(0.5), p95: percentile(0.95),
    p99: percentile(0.99), max: sorted.at(-1) }
}

async function measure(operation) {
  const start = performance.now()
  const result = await operation()
  return { result, ms: performance.now() - start }
}

async function fixture(car, content) {
  const session = await createRaceProofSession('111', digest('track'), digest(content), { car, laps: 1 }, now)
  const simulated = await simulateReplay(content, session.setup, [[MAX_REPLAY_TICKS, 0, 1, 0, 0]])
  if (!simulated.finished) throw new Error(`Benchmark fixture did not finish: ${car}: ${simulated.reason}`)
  const raw = JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[simulated.ticks, 0, 1, 0, 0]] })
  const receivedAt = now + 300_000
  const direct = () => verifyRaceProof(session, '111', content, raw, receivedAt)
  const request = { session, userId: '111', content, raw, receivedAt }
  const expected = await direct() // Warm module import, not part of measured samples.
  return { request, direct, expected, ticks: simulated.ticks }
}

function assertResult(result, expected) {
  if (result.timeMicros !== expected.timeMicros || result.proofHash !== expected.proofHash ||
      JSON.stringify(result.frames) !== JSON.stringify(expected.frames)) throw new Error('Non-deterministic benchmark output.')
}

async function benchmarkCase(car, surface, pool) {
  const { request, direct, expected, ticks } = await fixture(car, straightStage(surface))
  const isolated = () => pool.verify(request)
  const directMs = [], workerMs = []
  for (let i = 0; i < samples; i++) {
    for (const [operation, timings] of [[direct, directMs], [isolated, workerMs]]) {
      const { result, ms } = await measure(operation)
      assertResult(result, expected)
      timings.push(ms)
    }
  }
  return { car, surface, ticks, proofBytes: Buffer.byteLength(request.raw), directMs, workerMs }
}

// The first batch on each new pool includes the cost of starting its workers.
// Keep those samples in the original aggregate and its enforcement threshold.
function workerTimings(durations, firstBatchSize) {
  return { latency: stats(durations), coldLatency: stats(durations.slice(0, firstBatchSize)),
    warmLatency: stats(durations.slice(firstBatchSize)) }
}

async function benchmarkConcurrent() {
  // Longer straight stages with mixed surfaces and distant terrain. No AI,
  // pose injection or shortcuts; generate legal proof inputs outside timing.
  const terrain = Array.from({ length: 1500 }, (_, i) => ({
    column: i % 150, row: 20 + Math.floor(i / 150), kind: 'hill',
  }))
  const content = straightStage(surfaces, 121, terrain)
  const inputs = await Promise.all([fixture('blue', content), fixture('red', content)])
  const pool = new ReplayWorkerPool()
  const durations = []
  for (let i = 0; i < concurrentBatches; i++) {
    const jobs = inputs.map(input => measure(() => pool.verify(input.request)))
    const overflow = pool.verify(inputs[0].request).then(
      () => { throw new Error('Unexpected third worker admission.') },
      error => { if (error.status !== 429) throw error },
    )
    // Drain admitted jobs even if the overload assertion fails.
    const [results] = await Promise.all([Promise.all(jobs), overflow])
    for (const [index, result] of results.entries()) {
      assertResult(result.result, inputs[index].expected)
      durations.push(result.ms)
    }
  }
  return { description: 'two concurrent legal 12k-unit mixed-surface stages, 1500 terrain cells', ticks: inputs.map(input => input.ticks),
    ...workerTimings(durations, inputs.length) }
}

async function benchmarkRejected() {
  const { request } = await fixture('blue', straightStage('street'))
  const raw = JSON.stringify({ version: 1, sessionId: request.session.sessionId,
    controls: [[MAX_REPLAY_TICKS, 0, 0, 0, 0]] })
  const pool = new ReplayWorkerPool()
  const durations = []
  for (let i = 0; i < samples; i++) {
    const { ms } = await measure(async () => {
      try {
        await pool.verify({ ...request, raw })
      } catch (error) {
        if (error.message !== 'Replay ended before finish.') throw error
        return
      }
      throw new Error('Unfinished maximum-tick proof was accepted.')
    })
    durations.push(ms)
  }
  return { ticks: MAX_REPLAY_TICKS, ...workerTimings(durations, 1) }
}

const pool = new ReplayWorkerPool()
const cases = []
for (const car of cars) for (const surface of surfaces) cases.push(await benchmarkCase(car, surface, pool))
const warmDirect = stats(cases.flatMap(row => row.directMs))
const pooledWorker = stats(cases.flatMap(row => row.workerMs))
const concurrent = await benchmarkConcurrent()
const rejected = await benchmarkRejected()
console.log(JSON.stringify({ node: process.version, budgetMs, samplesPerCase: samples,
  scope: 'synthetic stages only; no network or Cosmos; pooled worker includes cold starts and recycling',
  warmDirect, pooledWorker, concurrent, rejected, cases }, null, 2))
if (process.argv.includes('--enforce') && (warmDirect.p95 > budgetMs || pooledWorker.p95 > budgetMs ||
    concurrent.latency.p95 > budgetMs || rejected.latency.p95 > budgetMs)) {
  process.exitCode = 1
}
