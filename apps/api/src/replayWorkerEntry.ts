import { parentPort } from 'node:worker_threads'
import { verifyRaceProof } from './replayVerification.js'
import type { ReplayWorkerJob, ReplayWorkerReply, ReplayWorkerResponse } from './replayWorker.js'
import { ReplayProofRejected } from './replayErrors.js'

if (!parentPort) throw new Error('Replay worker must run in an isolated thread.')
const port = parentPort

async function verify(job: ReplayWorkerJob): Promise<ReplayWorkerResponse> {
  const request = job.request
  let reply: ReplayWorkerReply
  try {
    const result = await verifyRaceProof(request.session, request.userId, request.content, request.raw, request.receivedAt)
    reply = { kind: 'verified', result }
  } catch (error) {
    reply = error instanceof ReplayProofRejected
      ? { kind: 'rejected', reason: error.message }
      : { kind: 'failed', reason: error instanceof Error ? error.message : 'Replay worker failed.' }
  }
  return { id: job.id, reply }
}

port.on('message', async (job: ReplayWorkerJob) => {
  port.postMessage(await verify(job))
})
