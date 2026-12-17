import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { describeVerifiedRace, MAX_GHOST_BYTES } from '../racing/raceRecords.js'
import { RankedAdmission } from '../racing/rankedAdmission.js'
import { ReplayProofRejected } from './replayErrors.js'
import { decodeRaceProof, raceProofHash } from './replayVerification.js'
import type { ReplayWorkerRequest, VerifiedProof } from './replayWorker.js'
import { MAX_VERIFIER_REQUEST_BYTES } from './verifierServiceContract.js'
import { VerifierCircuit } from './verifierCircuit.js'
import { VerifierUnavailable } from './verifierFailure.js'

const MAX_RESPONSE_BYTES = MAX_GHOST_BYTES + 8192
const DEADLINE_MS = 12_000
interface RemoteConfig { readonly url: string; readonly key: string }

function readConfig(): RemoteConfig {
  const raw = process.env.TRACKFORGE_VERIFIER_URL
  const key = process.env.TRACKFORGE_VERIFIER_KEY
  let url: URL
  try { url = new URL(raw ?? '') } catch { throw new VerifierUnavailable('configuration') }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      url.port || url.pathname !== '/api/internal/replay/verify' ||
      !url.hostname.endsWith('.azurewebsites.net') || url.hostname === 'trackforge-api-prod.azurewebsites.net' ||
      !key || key.length > 512 || /[\s]/.test(key)) throw new VerifierUnavailable('configuration')
  return { url: url.href, key }
}

async function readReply(response: Response): Promise<unknown> {
  const declared = response.headers.get('content-length')
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > MAX_RESPONSE_BYTES)) {
    await response.body?.cancel()
    throw new VerifierUnavailable('response')
  }
  const reader = response.body?.getReader()
  if (!reader) throw new VerifierUnavailable('response')
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const chunks: string[] = []
  let bytes = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      bytes += next.value.byteLength
      if (bytes > MAX_RESPONSE_BYTES) throw new VerifierUnavailable('response')
      chunks.push(decoder.decode(next.value, { stream: true }))
    }
    chunks.push(decoder.decode())
    return JSON.parse(chunks.join('')) as unknown
  } finally {
    await reader.cancel()
    reader.releaseLock()
  }
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function decodeVerifiedResult(value: unknown, input: ReplayWorkerRequest): VerifiedProof {
  if (!object(value) || Object.keys(value).length !== 2 || value.kind !== 'verified' || !object(value.result)) throw new VerifierUnavailable('validation')
  const r = value.result
  const s = input.session
  const c = r.category
  if (!object(c) || r.sessionId !== s.sessionId || r.userId !== s.userId ||
      r.finishedAt !== input.receivedAt || typeof r.timeMicros !== 'number' ||
      r.timeMicros > 300_000_000 || r.proofHash !== raceProofHash(s, decodeRaceProof(s.sessionId, input.raw).controls) ||
      c.trackId !== s.trackId || c.revision !== s.revision || c.physicsVersion !== s.physicsVersion ||
      c.car !== s.setup.car || c.laps !== s.setup.laps || c.mode !== 'time-trial' ||
      c.difficulty !== 'normal' || c.build !== 'stock') throw new VerifierUnavailable('validation')
  // The existing record validator bounds and validates every frame and category.
  // Its whitelist also strips arbitrary transport properties before commit.
  const result = r as unknown as VerifiedProof
  describeVerifiedRace(result, input.receivedAt)
  return result
}

function transportFailure(error: unknown): VerifierUnavailable {
  return new VerifierUnavailable(error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError') ? 'timeout' : 'network')
}

async function sendProof(input: ReplayWorkerRequest, config: RemoteConfig, send: typeof fetch): Promise<Response> {
  const body = JSON.stringify(input)
  if (Buffer.byteLength(body, 'utf8') > MAX_VERIFIER_REQUEST_BYTES) throw new VerifierUnavailable('requestSize')
  try {
    return await send(config.url, { method: 'POST', redirect: 'error',
      headers: { 'content-type': 'application/json', 'x-functions-key': config.key },
      body, signal: AbortSignal.timeout(DEADLINE_MS) })
  } catch (error) { throw transportFailure(error) }
}

async function decodeReply(reply: Response): Promise<unknown> {
  try { return await readReply(reply) }
  catch (error) {
    if (error instanceof VerifierUnavailable) throw error
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) throw transportFailure(error)
    throw new VerifierUnavailable('response')
  }
}

async function exchange(input: ReplayWorkerRequest, config: RemoteConfig, send: typeof fetch): Promise<VerifiedProof> {
  const reply = await sendProof(input, config, send)
  if (reply.status !== 200 && reply.status !== 422) {
    await reply.body?.cancel()
    if (reply.status === 429) throw new HttpError(HTTP_STATUS.tooManyRequests, 'Race verification is busy. Retry later.')
    throw new VerifierUnavailable('upstream', reply.status)
  }
  const value = await decodeReply(reply)
  if (reply.status === 422) {
    if (object(value) && Object.keys(value).length === 2 && value.kind === 'rejected' &&
        typeof value.reason === 'string' && value.reason.length > 0 && value.reason.length <= 512) {
      throw new ReplayProofRejected(value.reason)
    }
    throw new VerifierUnavailable('response')
  }
  try { return decodeVerifiedResult(value, input) }
  catch { throw new VerifierUnavailable('validation') }
}

function configured(config: () => RemoteConfig): RemoteConfig {
  try { return config() }
  catch { throw new VerifierUnavailable('configuration') }
}

/** Main API transport only: no local worker or automatic retry. Keep a single
 * instance per process so admission and circuit state survive request objects. */
export class RemoteVerifier {
  private readonly admission = new RankedAdmission(2)
  private readonly circuit: VerifierCircuit

  constructor(private readonly config: () => RemoteConfig = readConfig,
    private readonly send: typeof fetch = fetch, now: () => number = Date.now) {
    this.circuit = new VerifierCircuit(now)
  }

  requireConfigured(): void { configured(this.config) }

  async verify(input: ReplayWorkerRequest): Promise<VerifiedProof> {
    return this.admission.run(() => this.circuit.run(async () => {
      try { return await exchange(input, configured(this.config), this.send) }
      catch (error) {
        if (error instanceof ReplayProofRejected || error instanceof VerifierUnavailable ||
            error instanceof HttpError && error.status === 429) throw error
        // Do not expose network errors, credentials or remote response bodies.
        throw new VerifierUnavailable('network')
      }
    }))
  }
}

export const remoteVerifier = new RemoteVerifier()
