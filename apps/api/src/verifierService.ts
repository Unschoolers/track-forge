import type { HttpRequest, InvocationContext } from '@azure/functions'
import { HttpError, response } from './http.js'
import { RankedAdmission } from './rankedAdmission.js'
import { ReplayProofRejected } from './replayErrors.js'
import { replayWorkers, type ReplayWorkerPool } from './replayWorker.js'
import { decodeVerifierRequest, MAX_VERIFIER_REQUEST_BYTES } from './verifierServiceContract.js'

const admission = new RankedAdmission(2)

async function readRequest(request: HttpRequest): Promise<string> {
  const declared = request.headers.get('content-length')
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > MAX_VERIFIER_REQUEST_BYTES)) {
    throw new HttpError(413, 'Verifier request exceeds size limit.')
  }
  const reader = request.body?.getReader()
  if (!reader) throw new HttpError(400, 'Verifier body required.')
  const chunks: string[] = []
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      bytes += next.value.byteLength
      if (bytes > MAX_VERIFIER_REQUEST_BYTES) throw new HttpError(413, 'Verifier request exceeds size limit.')
      try { chunks.push(decoder.decode(next.value, { stream: true })) }
      catch { throw new HttpError(400, 'Invalid verifier UTF-8.') }
    }
    try { chunks.push(decoder.decode()) }
    catch { throw new HttpError(400, 'Invalid verifier UTF-8.') }
    return chunks.join('')
  } finally {
    await reader.cancel()
    reader.releaseLock()
  }
}

/** Registered ONLY by the separate verifier entrypoint with function-level
 * authentication. No player auth, Cosmos access, scoring or reward writes. */
export function verifierServiceHandler(workers: Pick<ReplayWorkerPool, 'verify'> = replayWorkers) {
  return async (request: HttpRequest, context: InvocationContext) => {
    try {
      if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
      return await admission.run(async () => {
        const input = decodeVerifierRequest(await readRequest(request))
        try {
          const result = await workers.verify(input)
          return response(200, { kind: 'verified', result })
        } catch (error) {
          // Only an actual proof rejection is definitive. Host failures, invalid
          // internal descriptors and version mismatch must remain retryable.
          if (error instanceof ReplayProofRejected) return response(422, { kind: 'rejected', reason: error.message })
          throw error
        }
      })
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message })
      context.error('Isolated replay verification failed', error instanceof Error ? error.name : 'Unknown error')
      return response(503, { error: 'Race verification temporarily unavailable.' })
    }
  }
}
