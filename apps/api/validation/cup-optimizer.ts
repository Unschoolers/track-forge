import { parentPort, workerData } from 'node:worker_threads'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import { isCupOptimization, optimizedLine, optimizeLines, type CupOptimization } from '@/application/calibration/cupLineOptimization'
import { summarizeConvergence } from '@/application/calibration/cupLineConvergence'
import type { CupLineSearchScope } from '@/application/calibration/mixedLineSearch'
import { CUP_SEARCH_BUDGET } from '@/application/calibration/lineSearch'
import { cupRoundRaceSettings } from '@/domain/race/cupRoundSettings'
import { decodeContent, encodeContent } from '../src/infrastructure/compressedContent'
import type { LineBatch, LineWork } from '../src/admin/cups/cupLineWorker'

const MAX_CHECKPOINT_BYTES = 12_000_000
const BATCH = 192
const PROBE = 16
const SLICE_MS = 5000

/** Time changes only the checkpoint boundary, never candidate order or score. */
function batch(scope: CupLineSearchScope, remaining: number, previous?: CupOptimization) {
  const start = performance.now()
  const first = optimizeLines(scope, Math.min(remaining, PROBE), previous)
  const elapsed = Math.max(1, performance.now() - start)
  const planned = Math.floor(PROBE * SLICE_MS / elapsed)
  const more = Math.min(remaining, BATCH, planned) - PROBE
  return more > 0 ? optimizeLines(scope, more, first) : first
}

async function scopeFor(job: LineWork): Promise<CupLineSearchScope> {
  const parsed = await parseSharedTrackImport(job.content)
  if (!parsed.ok) throw new Error('Invalid saved optimization course.')
  const settings = cupRoundRaceSettings(job.roundSettings, job.round, parsed.track.lighting)
  return { track: parsed.track, settings, car: job.car, index: job.driftSeconds === undefined ? 0 : job.round,
    driftSeconds: job.driftSeconds ?? 0 }
}

function unpack(content: string): CupOptimization {
  const raw = decodeContent(JSON.parse(content), MAX_CHECKPOINT_BYTES)
  const checkpoint: unknown = JSON.parse(raw)
  if (!isCupOptimization(checkpoint))
    throw new Error('Invalid calibration checkpoint.')
  return checkpoint
}

export async function optimizeCupRound(job: LineWork): Promise<LineBatch> {
  const scope = await scopeFor(job)
  const previous = job.checkpoint ? unpack(job.checkpoint) : undefined
  const remaining = CUP_SEARCH_BUDGET - (previous?.quality.attempts ?? 0)
  if (job.exportBest) {
    if (!previous || remaining) throw new Error('Optimization is incomplete.')
    return { kind: 'export', best: optimizedLine(scope, previous) }
  }
  const result = batch(scope, remaining, previous)
  const { quality } = result
  const attempts = quality.attempts
  const convergence = summarizeConvergence(result.convergence)
  const checkpoint = JSON.stringify(encodeContent(JSON.stringify(result), MAX_CHECKPOINT_BYTES))
  const progress = { completed: attempts, budget: CUP_SEARCH_BUDGET, quality, convergence,
    best: result.convergence.values.at(-1) ?? null }
  return { kind: 'batch', checkpoint, progress, done: attempts === CUP_SEARCH_BUDGET }
}

if (parentPort && workerData?.content) parentPort.postMessage(await optimizeCupRound(workerData))
