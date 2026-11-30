import { randomBytes, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { digest, isDigest, MAX_TRACK_CHARS, MAX_TRACK_BYTES } from './trackBackup.js'
import { decodeControls, MAX_REPLAY_BYTES, validSetup, type ReplayOutcome, type ReplaySetup } from './replayContract.js'

const bundleUrl = new URL('./race-verifier.mjs', import.meta.url)
let version: Promise<string> | undefined
export function physicsVersion(): Promise<string> {
  return version ??= readFile(bundleUrl).then(bytes => digest(bytes.toString('utf8')))
}
export interface RaceProofSession {
  readonly sessionId: string
  readonly userId: string
  readonly trackId: string
  readonly revision: string
  readonly physicsVersion: string
  readonly issuedAt: number
  readonly expiresAt: number
  readonly setup: ReplaySetup
}
interface Verifier {
  simulateReplay(content: string, setup: ReplaySetup, controls: unknown): Promise<ReplayOutcome>
}

/** Internal session descriptor only. Future persisted issuance must bind the
 * authenticated subject and owned/published revision before returning it.
 * Never accept this descriptor back from an untrusted client as authority. */
export async function createRaceProofSession(userId: string, trackId: string, revision: string,
  car: ReplaySetup['car'], laps: number, now: number): Promise<RaceProofSession> {
  const setup = { car, laps, seed: randomBytes(4).readUInt32LE(0) }
  if (!/^[0-9]{1,128}$/.test(userId) || !isDigest(trackId) || !isDigest(revision) ||
      !Number.isSafeInteger(now) || now < 0 || !validSetup(setup)) throw new Error('Invalid race session.')
  return { sessionId: randomUUID(), userId, trackId, revision, physicsVersion: await physicsVersion(),
    issuedAt: now, expiresAt: now + 15 * 60_000, setup }
}

/** Pure verification. No HTTP route, record write, or reward grant.
 * Trusted session is supplied by the server, not decoded from the proof. */
export async function verifyRaceProof(session: RaceProofSession, userId: string, content: string, raw: string, now: number) {
  if (session.userId !== userId || now < session.issuedAt || now >= session.expiresAt) throw new Error('Invalid or expired race session.')
  if (session.physicsVersion !== await physicsVersion()) throw new Error('Race physics version changed.')
  if (content.length > MAX_TRACK_CHARS || Buffer.byteLength(content, 'utf8') > MAX_TRACK_BYTES ||
      digest(content) !== session.revision) throw new Error('Race track revision changed.')
  if (Buffer.byteLength(raw, 'utf8') > MAX_REPLAY_BYTES) throw new Error('Race proof exceeds size limit.')
  let input: unknown
  try { input = JSON.parse(raw) } catch { throw new Error('Invalid race proof JSON.') }
  const { controls, ticks } = decodeControls(input)
  // The client cannot report a result, clock, seed or setup in this payload.
  const verifier = await import(bundleUrl.href) as Verifier
  const result = await verifier.simulateReplay(content, session.setup, controls)
  if (!result.finished) throw new Error(result.reason)
  if (result.ticks !== ticks) throw new Error('Replay contains controls after finish.')
  return { sessionId: session.sessionId, userId, category: { trackId: session.trackId, revision: session.revision,
    physicsVersion: session.physicsVersion, car: session.setup.car, difficulty: 'normal' as const,
    mode: 'time-trial' as const, routeKind: result.routeKind, direction: result.direction, laps: session.setup.laps,
    build: 'stock' as const }, finishedAt: now, timeMicros: result.timeMicros, frames: result.frames,
    proofHash: digest(JSON.stringify([session.sessionId, session.physicsVersion, session.revision, session.setup.seed, controls])) }
}
