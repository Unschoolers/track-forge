import { parentPort, workerData } from 'node:worker_threads'
import { verifyRaceProof } from './replayVerification.js'
import type { ReplayWorkerRequest } from './replayWorker.js'

if (!parentPort) throw new Error('Replay worker must run in an isolated thread.')
const request = workerData as ReplayWorkerRequest
const result = await verifyRaceProof(request.session, request.userId, request.content, request.raw, request.receivedAt)
parentPort.postMessage(result)
