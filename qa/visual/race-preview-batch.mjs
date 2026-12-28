import { availableParallelism } from 'node:os'

const GIBIBYTE = 1_073_741_824
const AUTO_WORKERS = 2
const CPUS_PER_WORKER = 2
const SHARED_MEMORY = GIBIBYTE
const PHONE_MEMORY_PER_WORKER = GIBIBYTE
const HD_MEMORY_PER_WORKER = PHONE_MEMORY_PER_WORKER + GIBIBYTE
const LARGE_VIEWPORT_PIXELS = 1_000_000

export function workerCount(jobs, requested, resources = {
  parallelism: availableParallelism(),
  availableMemoryBytes: process.availableMemory(),
}) {
  // Leave headroom for the shared browser and Vite. Size a mixed batch for
  // its largest viewport because the workers can pick up any case.
  const hasLargeViewport = jobs.some(({ viewport }) => viewport.width * viewport.height > LARGE_VIEWPORT_PIXELS)
  const memoryPerWorker = hasLargeViewport ? HD_MEMORY_PER_WORKER : PHONE_MEMORY_PER_WORKER
  const cpuSlots = Math.floor(resources.parallelism / CPUS_PER_WORKER)
  const memorySlots = Math.floor((resources.availableMemoryBytes - SHARED_MEMORY) / memoryPerWorker)
  const resourceLimit = Math.max(1, Math.min(cpuSlots, memorySlots))
  return Math.min(jobs.length, requested ?? AUTO_WORKERS, resourceLimit)
}

async function executeCase(job, runCase) {
  const started = performance.now()
  try {
    await runCase(job)
    return { id: job.id, ok: true, elapsedMs: Math.round(performance.now() - started) }
  } catch (error) {
    return {
      id: job.id, ok: false, elapsedMs: Math.round(performance.now() - started),
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

export async function runBatch(jobs, workers, runCase) {
  const results = new Array(jobs.length)
  let nextIndex = 0

  async function runWorker() {
    while (nextIndex < jobs.length) {
      const index = nextIndex++
      results[index] = await executeCase(jobs[index], runCase)
    }
  }

  await Promise.all(Array.from({ length: Math.min(jobs.length, workers) }, runWorker))
  return results
}
