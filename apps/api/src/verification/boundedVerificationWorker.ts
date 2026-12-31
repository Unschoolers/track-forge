import { Worker } from 'node:worker_threads'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

const MAX_ACTIVE_WORKERS = 2
const WORKER_TIMEOUT_MS = 10_000

interface VerificationTask<Job, Reply> {
  readonly url: URL
  readonly workerData: string
  readonly job: Job
  readonly readReply: (reply: unknown) => Reply
  readonly label: string
}

let active = 0

function exchange<Job, Reply>(worker: Worker, task: VerificationTask<Job, Reply>): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new HttpError(HTTP_STATUS.serviceUnavailable, `${task.label} verification timed out. Retry later.`)), WORKER_TIMEOUT_MS)
    worker.once('message', (reply: unknown) => {
      clearTimeout(timer)
      try { resolve(task.readReply(reply)) }
      catch (error) { reject(error) }
    })
    worker.once('error', error => {
      clearTimeout(timer)
      reject(error)
    })
    worker.once('exit', code => {
      clearTimeout(timer)
      reject(new Error(`${task.label} verifier exited before completing its job (code ${code}).`))
    })
    worker.postMessage(task.job)
  })
}

/** Share the bounded one-shot verifier admission budget, without a pending queue. */
export async function runBoundedVerificationWorker<Job, Reply>(task: VerificationTask<Job, Reply>): Promise<Reply> {
  if (active >= MAX_ACTIVE_WORKERS) throw new HttpError(HTTP_STATUS.tooManyRequests, `${task.label} verification is busy. Retry later.`)
  active++
  let worker: Worker | undefined
  try {
    worker = new Worker(task.url, { workerData: task.workerData,
      resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 } })
    return await exchange(worker, task)
  } finally {
    try { await worker?.terminate() }
    finally { active-- }
  }
}
