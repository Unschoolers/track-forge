import { Worker } from 'node:worker_threads'
import type { ArcadeKind, ArcadeScore } from '../../../../src/domain/playground/arcade.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

const MAX_ACTIVE_WORKERS = 2
const WORKER_TIMEOUT_MS = 10_000
export const ARCADE_WORKER = 'arcade-verifier'

export interface ValidatedArcadeLevel {
  readonly kind: ArcadeKind
  readonly level: unknown
}

export type ArcadeWorkerJob =
  | { readonly kind: 'validate'; readonly level: unknown }
  | { readonly kind: 'verify'; readonly level: unknown; readonly proof: unknown }

export type ArcadeWorkerReply =
  | { readonly kind: 'validate'; readonly result: ValidatedArcadeLevel | null }
  | { readonly kind: 'verify'; readonly result: ArcadeScore | null }

let active = 0

function exchange(worker: Worker, job: ArcadeWorkerJob): Promise<ArcadeWorkerReply> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new HttpError(HTTP_STATUS.serviceUnavailable, 'Arcade verification timed out. Retry later.')), WORKER_TIMEOUT_MS)
    worker.once('message', (reply: ArcadeWorkerReply) => {
      clearTimeout(timer)
      if (reply?.kind === job.kind) resolve(reply)
      else reject(new Error('Unexpected Arcade verifier reply.'))
    })
    worker.once('error', error => {
      clearTimeout(timer)
      reject(error)
    })
    worker.once('exit', code => {
      clearTimeout(timer)
      reject(new Error(`Arcade verifier exited before completing its job (code ${code}).`))
    })
    worker.postMessage(job)
  })
}

/** Admit at most two isolated jobs per API process, with no pending queue. */
export async function runArcadeJob(job: ArcadeWorkerJob): Promise<ArcadeWorkerReply> {
  if (active >= MAX_ACTIVE_WORKERS) throw new HttpError(HTTP_STATUS.tooManyRequests, 'Arcade verification is busy. Retry later.')
  active++
  let worker: Worker | undefined
  try {
    worker = new Worker(new URL('../arcade-verifier.mjs', import.meta.url), {
      workerData: ARCADE_WORKER,
      resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
    })
    return await exchange(worker, job)
  } finally {
    try { await worker?.terminate() }
    finally { active-- }
  }
}
