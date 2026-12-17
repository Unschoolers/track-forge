import { logBackendException } from '../infrastructure/backendException.js'
import { logOperationFailure } from '../infrastructure/operationFailureTelemetry.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { HttpError, response } from '../http/http.js'
import { RankedAdmission } from '../racing/rankedAdmission.js'
import { ReplayProofRejected } from './replayErrors.js'
import { replayWorkers } from './replayWorker.js'
import type { ReplayVerifier } from './replayVerifier.js'
import { decodeVerifierRequest, MAX_VERIFIER_REQUEST_BYTES } from './verifierServiceContract.js'

const admission = new RankedAdmission(2)

async function readRequest(request: HttpRequest): Promise<string> {
  const declared = request.headers.get('content-length')
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > MAX_VERIFIER_REQUEST_BYTES)) {
    throw new HttpError(HTTP_STATUS.contentTooLarge, 'Verifier request exceeds size limit.')
  }
  const reader = request.body?.getReader()
  if (!reader) throw new HttpError(HTTP_STATUS.badRequest, 'Verifier body required.')
  const chunks: string[] = []
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      bytes += next.value.byteLength
      if (bytes > MAX_VERIFIER_REQUEST_BYTES) throw new HttpError(HTTP_STATUS.contentTooLarge, 'Verifier request exceeds size limit.')
      try { chunks.push(decoder.decode(next.value, { stream: true })) }
      catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid verifier UTF-8.') }
    }
    try { chunks.push(decoder.decode()) }
    catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid verifier UTF-8.') }
    return chunks.join('')
  } finally {
    await reader.cancel()
    reader.releaseLock()
  }
}

/** Registered ONLY by the separate verifier entrypoint with function-level
 * authentication. No player auth, Cosmos access, scoring or reward writes. */
export function verifierServiceHandler(workers: ReplayVerifier = replayWorkers) {
  return async (request: HttpRequest, context: InvocationContext) => {
    try {
      if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
      return await admission.run(async () => {
        const input = decodeVerifierRequest(await readRequest(request))
        try {
          const result = await workers.verify(input)
          return response(HTTP_STATUS.ok, { kind: 'verified', result })
        } catch (error) {
          // Only an actual proof rejection is definitive. Host failures, invalid
          // internal descriptors and version mismatch must remain retryable.
          if (error instanceof ReplayProofRejected) return response(HTTP_STATUS.unprocessableContent, { kind: 'rejected', reason: error.message })
          throw error
        }
      })
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message })
      logBackendException(context, 'Isolated replay verification failed', error)
      logOperationFailure(context, 'request', error)
      return response(HTTP_STATUS.serviceUnavailable, { error: 'Race verification temporarily unavailable.' })
    }
  }
}
