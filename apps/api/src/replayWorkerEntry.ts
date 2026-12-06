import { parentPort, workerData } from 'node:worker_threads'
import { verifyRaceProof } from './replayVerification.js'
import type { ReplayWorkerRequest, ReplayWorkerReply } from './replayWorker.js'
import { ReplayProofRejected } from './replayErrors.js'

if (!parentPort) throw new Error('Replay worker must run in an isolated thread.')
const request = workerData as ReplayWorkerRequest
let reply: ReplayWorkerReply
try {
  const result = await verifyRaceProof(request.session, request.userId, request.content, request.raw, request.receivedAt)
  reply = { kind: 'verified', result }
} catch (error) {
  if (!(error instanceof ReplayProofRejected)) throw error
  reply = { kind: 'rejected', reason: error.message }
}
parentPort.postMessage(reply)
