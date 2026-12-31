import { Worker } from 'node:worker_threads'
import { readFile } from 'node:fs/promises'
import { cupDriftSeconds } from '../../../../../src/domain/race/mixedCup.js'
import type { CupLineReport } from '../../../../../src/domain/race/cupLineReport.js'
import type { CupDraft } from './adminCupDrafts.js'
import { digest } from '../../tracks/trackBackup.js'

export interface LineWork {
  readonly content: string
  readonly round: number
  readonly car: CupDraft['definition']['car']
  readonly roundSettings: CupDraft['definition']['roundSettings']
  readonly driftSeconds: number | undefined
  readonly checkpoint: string | undefined
  readonly exportBest: boolean
}
export type LineBatch = { readonly kind: 'export'; readonly best: unknown } | {
  readonly kind: 'batch'
  readonly checkpoint: string
  readonly progress: CupLineReport
  readonly done: boolean
}

const url = new URL('../../cup-optimizer.mjs', import.meta.url)
const DEADLINE_MS = 45_000
const WORKER_HEAP_MB = 256
let engine: string | undefined

/** Scope saved traces to the exact packaged solver, pilot and checkpoint codec. */
export async function lineEngineVersion() {
  engine ??= digest(await readFile(url, 'utf8'))
  return engine
}

export function lineWork(draft: CupDraft, round: number, checkpoint?: string, exportBest = false): LineWork {
  const { car, roundSettings, calibration } = draft.definition
  const track = draft.tracks[round]
  if (!track || digest(track.content) !== track.revision) throw new Error('Cup optimization course changed.')
  return { content: track.content, car, round, roundSettings, driftSeconds: cupDriftSeconds(calibration, round), checkpoint, exportBest }
}

function receive(worker: Worker) {
  return new Promise<LineBatch>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Cup optimization timed out.')), DEADLINE_MS)
    worker.once('message', (result: LineBatch) => { clearTimeout(timer); resolve(result) })
    worker.once('error', error => { clearTimeout(timer); reject(error) })
    worker.once('exit', () => { clearTimeout(timer); reject(new Error('Cup optimization stopped.')) })
  })
}

/** Never occupy a replay-verification slot or execute the pilot on the HTTP event loop. */
export async function runLineWorker(workerData: LineWork) {
  const worker = new Worker(url, { workerData, resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB } })
  try { return await receive(worker) }
  finally { await worker.terminate() }
}
