import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runBatch, workerCount } from './race-preview-batch.mjs'

const phone = { viewport: { width: 844, height: 390 } }
const portrait = { viewport: { width: 390, height: 844 } }
const hd = { viewport: { width: 1920, height: 1080 } }
const gibibyte = 1024 ** 3
const roomy = { parallelism: 8, availableMemoryBytes: 4 * gibibyte }

test('auto sizing leaves CPU and memory headroom and accounts for a mixed HD batch', () => {
  const phones = [phone, portrait, phone]
  assert.equal(workerCount(phones, undefined, roomy), 1)
  assert.equal(workerCount(phones, undefined, { ...roomy, parallelism: 2 }), 1)
  assert.equal(workerCount(phones, undefined, { ...roomy, availableMemoryBytes: 2 * gibibyte }), 1)
  assert.equal(workerCount([phone, portrait, hd], undefined, roomy), 1)
})

test('an explicit worker limit still respects available resources and case count', () => {
  assert.equal(workerCount([phone, portrait, phone], 4, roomy), 3)
  assert.equal(workerCount([phone, hd], 8, roomy), 1)
  assert.equal(workerCount([phone, portrait], 1, roomy), 1)
  assert.equal(workerCount([phone], 4, roomy), 1)
  assert.equal(workerCount([], undefined, roomy), 0)
})

test('batch frees a worker after a failure and returns all results in manifest order', async () => {
  const jobs = [{ id: 'slow' }, { id: 'failure' }, { id: 'next' }]
  const gates = jobs.map(() => Promise.withResolvers())
  const starts = jobs.map(() => Promise.withResolvers())
  const started = []
  const batch = runBatch(jobs, 2, job => {
    const index = jobs.indexOf(job)
    started.push(job.id)
    starts[index].resolve()
    return gates[index].promise
  })

  await Promise.all([starts[0].promise, starts[1].promise])
  assert.deepEqual(started, ['slow', 'failure'])
  gates[1].reject(new Error('capture failed'))
  await starts[2].promise
  assert.deepEqual(started, ['slow', 'failure', 'next'])
  gates[2].resolve()
  gates[0].resolve()

  const results = await batch
  assert.ok(results.every(({ elapsedMs }) => Number.isFinite(elapsedMs) && elapsedMs >= 0))
  assert.deepEqual(results.map(({ elapsedMs, ...result }) => result), [
    { id: 'slow', ok: true },
    { id: 'failure', ok: false, error: 'capture failed' },
    { id: 'next', ok: true },
  ])
})
