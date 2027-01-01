import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { ReplayProofRejected } from './replayErrors.js'
import { PLAYER_ATTRIBUTES } from '../../../../src/domain/race/playerStatAllocation.js'
import { digest, isDigest, MAX_TRACK_CHARS, MAX_TRACK_BYTES } from '../tracks/trackBackup.js'
import { decodeControls, decodeReplaySetup, MAX_REPLAY_BYTES, REPLAY_VERSION, validSetup, validDriftReplayFields, type ReplayControl, type ServerReplayOutcome as ReplayOutcome, type ReplaySetup } from './replayContract.js'

const bundleUrl = new URL('../race-verifier.mjs', import.meta.url)
interface VerifierBuild { readonly version: string; readonly url: URL }
let liveBuild: VerifierBuild | undefined
const retained = new Map<string, VerifierBuild>()

/** Only server-pinned Cup sessions may select a historical, locally packaged
 * verifier. Missing builds stay retryable. Never run a different simulation. */
async function verifierBuild(pinned?: string): Promise<VerifierBuild> {
  liveBuild ??= { version: digest(await readFile(bundleUrl, 'utf8')), url: bundleUrl }
  if (pinned === undefined || pinned === liveBuild.version) return liveBuild
  if (!isDigest(pinned)) throw new Error('Invalid Cup verifier identity.')
  const known = retained.get(pinned)
  if (known) return known
  const url = new URL(`../cup-verifiers/${pinned}.mjs`, import.meta.url)
  const bytes = await readFile(url)
  if (digest(bytes.toString('utf8')) !== pinned) throw new Error('Cup verifier does not match its original build.')
  const build = { version: pinned, url }
  retained.set(pinned, build)
  return build
}

export async function physicsVersion(pinnedCupVersion?: string): Promise<string> {
  return (await verifierBuild(pinnedCupVersion)).version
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
  simulateCupDriftReplay?(content: string, setup: ReplaySetup, controls: unknown): ReplayOutcome
}

/** Internal session descriptor only. Future persisted issuance must bind the
 * authenticated subject and owned/published revision before returning it.
 * Never accept this descriptor back from an untrusted client as authority. */
export async function createRaceProofSession(userId: string, trackId: string, revision: string,
  race: Pick<ReplaySetup, 'car' | 'laps' | 'cup' | 'playerTuning'> & { readonly cupPhysicsVersion?: string }, now: number): Promise<RaceProofSession> {
  const { cupPhysicsVersion, ...settings } = race
  const setup = decodeReplaySetup({ ...settings, seed: randomBytes(4).readUInt32LE(0) })
  if (!validUserId(userId) || !isDigest(trackId) || !isDigest(revision) ||
      !Number.isSafeInteger(now) || now < 0 || !setup) throw new Error('Invalid race session.')
  if (setup.cup) Object.freeze(setup.cup)
  return Object.freeze({ sessionId: randomUUID(), userId, trackId, revision, physicsVersion: await physicsVersion(setup.cup ? cupPhysicsVersion : undefined),
    issuedAt: now, expiresAt: now + 15 * 60_000, setup: Object.freeze(setup) })
}

const validUserId = isPlayerId
function validSessionWindow(session: RaceProofSession, now: number): boolean {
  return Number.isSafeInteger(now) && Number.isSafeInteger(session.issuedAt) && session.issuedAt >= 0 &&
    Number.isSafeInteger(session.expiresAt) && session.expiresAt === session.issuedAt + 15 * 60_000 &&
    now >= session.issuedAt && now < session.expiresAt
}

function requireReplaySession(session: RaceProofSession, userId: string, now: number): void {
  if (session.userId !== userId || !validUserId(userId) || !validSessionWindow(session, now) ||
      !/^[a-f0-9-]{36}$/.test(session.sessionId) || !isDigest(session.trackId) ||
      !isDigest(session.revision) || !validSetup(session.setup)) throw new Error('Invalid or expired race session.')
}

/** Only owner-authorized line issuance uses this track namespace. Reconstruct it
 * from the persisted session so a replay cannot request a timing exception. */
export function studioLineTrackId(cupRevision: string, roundIndex: number, courseDigest: string): string {
  return digest(JSON.stringify(['cup-studio-line', cupRevision, roundIndex, courseDigest]))
}

export function isStudioLineSession(session: RaceProofSession): boolean {
  const { cup, playerTuning } = session.setup
  return !!cup && !playerTuning && session.trackId === studioLineTrackId(cup.revision, cup.roundIndex, session.revision)
}

const REPLAY_TICKS_PER_SECOND = 60
const MS_PER_SECOND = 1000
const ELAPSED_TOLERANCE_MS = MS_PER_SECOND

function requireReplayTime(session: RaceProofSession, ticks: number, now: number): void {
  // Live runs retain the one-second tolerance. Studio computes its inputs before issuance.
  const durationMs = ticks * MS_PER_SECOND / REPLAY_TICKS_PER_SECOND
  if (now - session.issuedAt + ELAPSED_TOLERANCE_MS < durationMs && !isStudioLineSession(session))
    throw new ReplayProofRejected('Replay exceeds elapsed server time.')
}

/** Pure verification. No HTTP route, record write, or reward grant.
 * Trusted session is supplied by the server, not decoded from the proof. */
export async function verifyRaceProof(session: RaceProofSession, userId: string, content: string, raw: string, now: number) {
  requireReplaySession(session, userId, now)
  const build = await verifierBuild(session.setup.cup ? session.physicsVersion : undefined)
  if (session.physicsVersion !== build.version) throw new Error('Race physics version changed.')
  if (content.length > MAX_TRACK_CHARS || Buffer.byteLength(content, 'utf8') > MAX_TRACK_BYTES ||
      digest(content) !== session.revision) throw new Error('Race track revision changed.')
  const { controls, ticks } = decodeRaceProof(session.sessionId, raw)
  requireReplayTime(session, ticks, now)
  // The client cannot report a result, clock, seed or setup in this payload.
  const result = await simulateProof(build, content, session.setup, controls)
  if (!result.finished) throw new ReplayProofRejected(result.reason)
  if (result.ticks !== ticks) throw new ReplayProofRejected('Replay contains controls after finish.')
  if (!validReplayDriftPoints(result.driftPoints, session.setup.cup?.driftSeconds, result.driftQuest)) throw new Error('Wrong replay result discipline.')
  return { sessionId: session.sessionId, userId, category: { trackId: session.trackId, revision: session.revision,
    physicsVersion: session.physicsVersion, car: session.setup.car, difficulty: 'normal' as const,
    mode: 'time-trial' as const, routeKind: result.routeKind, direction: result.direction, laps: session.setup.laps,
    build: replayBuildIdentity(session.setup) }, finishedAt: now, timeMicros: result.timeMicros, frames: result.frames,
    proofHash: raceProofHash(session, controls), ...(result.driftPoints !== undefined ? { driftPoints: result.driftPoints } : {}),
    ...(result.driftQuest ? { driftQuest: result.driftQuest } : {}) }
}

async function simulateProof(build: VerifierBuild, content: string, setup: ReplaySetup, controls: readonly ReplayControl[]) {
  const verifier = await import(build.url.href) as Verifier
  if (setup.cup?.driftSeconds === undefined) return verifier.simulateReplay(content, setup, controls)
  if (typeof verifier.simulateCupDriftReplay !== 'function') throw new Error('Pinned verifier does not support Cup Drift.')
  return verifier.simulateCupDriftReplay(content, setup, controls)
}

export function validReplayDriftPoints(points: unknown, driftSeconds?: number, evidence?: unknown): boolean {
  return (driftSeconds !== undefined) === (points !== undefined) && validDriftReplayFields(points, evidence)
}

/** Canonical proof identity binds the exact normalized inputs to the server session. */
export function raceProofHash(session: RaceProofSession, controls: readonly ReplayControl[]): string {
  const identity = [REPLAY_VERSION, session.sessionId, session.userId, session.trackId,
    session.physicsVersion, session.revision, session.setup.car, session.setup.laps, session.setup.seed]
  const cup = session.setup.cup
  // Preserve existing ranked hashes byte for byte; domain-separate Cup proofs.
  const binding = cup ? ['weekly-cup-v1', cup.attemptId, cup.revision, cup.roundIndex, cup.lighting, cup.weather] : []
  const drift = cup?.driftSeconds === undefined ? [] : ['weekly-cup-drift-v1', cup.driftSeconds]
  const tuning = replayTuningBinding(session.setup)
  return digest(JSON.stringify([...identity, ...binding, ...drift, ...tuning, controls]))
}

/** Canonical immutable tuning binding, absent for all historical stock proofs. */
function replayTuningBinding(setup: ReplaySetup) {
  const tuning = setup.playerTuning
  return tuning ? ['weekly-cup-tuning-v1', tuning.revision, ...PLAYER_ATTRIBUTES.map(attribute => tuning.allocation[attribute])] : []
}

export function replayBuildIdentity(setup: ReplaySetup): string {
  return setup.playerTuning ? digest(JSON.stringify(replayTuningBinding(setup))) : 'stock'
}

/** Shared proof envelope parser for the coordinator and the isolated verifier. */
export function decodeRaceProof(sessionId: string, raw: string) {
  if (Buffer.byteLength(raw, 'utf8') > MAX_REPLAY_BYTES) throw new ReplayProofRejected('Race proof exceeds size limit.')
  let input: unknown
  try { input = JSON.parse(raw) } catch { throw new ReplayProofRejected('Invalid race proof JSON.') }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ReplayProofRejected('Invalid race proof envelope.')
  const envelope = input as Record<string, unknown>
  if (Object.keys(envelope).length !== 3 || envelope.version !== REPLAY_VERSION || envelope.sessionId !== sessionId) {
    throw new ReplayProofRejected('Invalid race proof envelope or session.')
  }
  return decodeProofControls(envelope.controls)
}

function decodeProofControls(value: unknown) {
  try { return decodeControls(value) }
  catch { throw new ReplayProofRejected('Invalid replay controls.') }
}
