import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { describeVerifiedRace, MAX_GHOST_BYTES } from '../racing/raceRecords.js'
import { RankedAdmission } from '../racing/rankedAdmission.js'
import { ReplayProofRejected } from './replayErrors.js'
import { decodeRaceProof, raceProofHash } from './replayVerification.js'
import type { ReplayWorkerRequest, VerifiedProof } from './replayWorker.js'
import { MAX_VERIFIER_REQUEST_BYTES } from './verifierServiceContract.js'
import { VerifierCircuit } from './verifierCircuit.js'

const MAX_RESPONSE_BYTES = MAX_GHOST_BYTES + 8192
const DEADLINE_MS = 12_000
interface RemoteConfig { readonly url: string; readonly key: string }

function unavailable(): HttpError { return new HttpError(HTTP_STATUS.serviceUnavailable, 'Race verification temporarily unavailable.') }

function readConfig(): RemoteConfig {
  const raw = process.env.TRACKFORGE_VERIFIER_URL
  const key = process.env.TRACKFORGE_VERIFIER_KEY
  let url: URL
  try { url = new URL(raw ?? '') } catch { throw unavailable() }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      url.port || url.pathname !== '/api/internal/replay/verify' ||
      !url.hostname.endsWith('.azurewebsites.net') || url.hostname === 'trackforge-api-prod.azurewebsites.net' ||
      !key || key.length > 512 || /[\s]/.test(key)) throw unavailable()
  return { url: url.href, key }
}

async function readReply(response: Response): Promise<unknown> {
  const declared = response.headers.get('content-length')
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > MAX_RESPONSE_BYTES)) {
    await response.body?.cancel()
    throw unavailable()
  }
  const reader = response.body?.getReader()
  if (!reader) throw unavailable()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const chunks: string[] = []
  let bytes = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      bytes += next.value.byteLength
      if (bytes > MAX_RESPONSE_BYTES) throw unavailable()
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
  if (!object(value) || Object.keys(value).length !== 2 || value.kind !== 'verified' || !object(value.result)) throw unavailable()
  const r = value.result
  const s = input.session
  const c = r.category
  if (!object(c) || r.sessionId !== s.sessionId || r.userId !== s.userId ||
      r.finishedAt !== input.receivedAt || typeof r.timeMicros !== 'number' ||
      r.timeMicros > 300_000_000 || r.proofHash !== raceProofHash(s, decodeRaceProof(s.sessionId, input.raw).controls) ||
      c.trackId !== s.trackId || c.revision !== s.revision || c.physicsVersion !== s.physicsVersion ||
      c.car !== s.setup.car || c.laps !== s.setup.laps || c.mode !== 'time-trial' ||
      c.difficulty !== 'normal' || c.build !== 'stock') throw unavailable()
  // The existing record validator bounds and validates every frame and category.
  // Its whitelist also strips arbitrary transport properties before commit.
  const result = r as unknown as VerifiedProof
  describeVerifiedRace(result, input.receivedAt)
  return result
}

async function exchange(input: ReplayWorkerRequest, config: RemoteConfig, send: typeof fetch): Promise<VerifiedProof> {
  const body = JSON.stringify(input)
  if (Buffer.byteLength(body, 'utf8') > MAX_VERIFIER_REQUEST_BYTES) throw unavailable()
  const reply = await send(config.url, { method: 'POST', redirect: 'error',
    headers: { 'content-type': 'application/json', 'x-functions-key': config.key },
    body, signal: AbortSignal.timeout(DEADLINE_MS) })
  if (reply.status !== 200 && reply.status !== 422) {
    await reply.body?.cancel()
    if (reply.status === 429) throw new HttpError(HTTP_STATUS.tooManyRequests, 'Race verification is busy. Retry later.')
    throw unavailable()
  }
  const value = await readReply(reply)
  if (reply.status === 422) {
    if (object(value) && Object.keys(value).length === 2 && value.kind === 'rejected' &&
        typeof value.reason === 'string' && value.reason.length > 0 && value.reason.length <= 512) {
      throw new ReplayProofRejected(value.reason)
    }
    throw unavailable()
  }
  return decodeVerifiedResult(value, input)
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

  requireConfigured(): void { this.config() }

  async verify(input: ReplayWorkerRequest): Promise<VerifiedProof> {
    return this.admission.run(() => this.circuit.run(async () => {
      try { return await exchange(input, this.config(), this.send) }
      catch (error) {
        if (error instanceof ReplayProofRejected || error instanceof HttpError && error.status === 429) throw error
        // Do not expose network errors, credentials or remote response bodies.
        throw unavailable()
      }
    }))
  }
}

export const remoteVerifier = new RemoteVerifier()
