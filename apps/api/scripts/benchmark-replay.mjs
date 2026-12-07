import { performance } from 'node:perf_hooks'
import { createRaceProofSession, verifyRaceProof } from '../dist/apps/api/src/replayVerification.js'
import { ReplayWorkerPool } from '../dist/apps/api/src/replayWorker.js'
import { digest } from '../dist/apps/api/src/trackBackup.js'
import { simulateReplay } from '../dist/apps/api/src/race-verifier.mjs'

const cars = ['blue', 'red', 'green', 'yellow']
const surfaces = ['street', 'dirt', 'ice']
const samples = 5
const budgetMs = 100
const now = 1_800_000_000_000

function straightStage(surface) {
  return JSON.stringify({ format: 'trackforge-track', formatVersion: 1,
    track: { id: 'straight', name: 'Straight stage', routeKind: 'point-to-point', version: 8,
      points: Array.from({ length: 13 }, (_, i) => ({ x: i * 100, y: 0, surface })),
      trees: [], terrain: { cellSize: 32, cells: [] } } })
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

async function benchmarkCase(car, surface, pool) {
  const content = straightStage(surface)
  const session = await createRaceProofSession('111', digest('track'), digest(content), car, 1, now)
  const simulated = await simulateReplay(content, session.setup, [[3600, 0, 1, 0, 0]])
  if (!simulated.finished) throw new Error('Benchmark fixture did not finish: ' + car + '/' + surface)
  const raw = JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[simulated.ticks, 0, 1, 0, 0]] })
  const receivedAt = now + 300_000
  const direct = () => verifyRaceProof(session, '111', content, raw, receivedAt)
  const isolated = () => pool.verify({ session, userId: '111', content, raw, receivedAt })
  const expected = await direct() // Warm module import, not part of measured samples.
  const directMs = [], workerMs = []
  for (let i = 0; i < samples; i++) {
    for (const [operation, timings] of [[direct, directMs], [isolated, workerMs]]) {
      const { result, ms } = await measure(operation)
      if (result.timeMicros !== expected.timeMicros || result.proofHash !== expected.proofHash ||
          JSON.stringify(result.frames) !== JSON.stringify(expected.frames)) throw new Error('Non-deterministic benchmark output.')
      timings.push(ms)
    }
  }
  return { car, surface, ticks: simulated.ticks, proofBytes: Buffer.byteLength(raw), directMs, workerMs }
}

const pool = new ReplayWorkerPool()
const cases = []
for (const car of cars) for (const surface of surfaces) cases.push(await benchmarkCase(car, surface, pool))
const warmDirect = stats(cases.flatMap(row => row.directMs))
const freshWorker = stats(cases.flatMap(row => row.workerMs))
console.log(JSON.stringify({ node: process.version, budgetMs, samplesPerCase: samples,
  scope: 'straight-stage baseline only; no network or Cosmos; fresh worker includes startup/termination',
  warmDirect, freshWorker, cases }, null, 2))
if (process.argv.includes('--enforce') && (warmDirect.p95 > budgetMs || freshWorker.p95 > budgetMs)) {
  process.exitCode = 1
}
