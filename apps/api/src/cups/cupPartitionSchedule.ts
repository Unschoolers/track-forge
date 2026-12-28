import { checkPublishedPrize } from './publishedSkin.js'
import { requirePublishedRacer } from '../admin/racerStore.js'
import { decodeRacerRef, type RacerRef } from '../../../../src/domain/contentStudio/racers.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { decodeWeeklyCupConfiguration, isVerifiedCup, cupDisplayTitle, cupExtraReward, validCupRewardOverride, type CupSnapshot, type CupEffectiveWindow } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { beginCupFinalization, decodeCupLifecycle, newCupLifecycle, type CupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'
import { storeOfficialCupCourses } from './weeklyCupCourseStore.js'
import { defaultWeeklyCup, isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import type { CupReward } from '../../../../src/domain/race/weeklyEvents.js'
import { cupPartitionId, PARTITION_PUBLICATION_BUFFER_MS, usesCupPartition } from './cupStorageLocation.js'
import { createCupRepository, type CupRepository, type CupWrite } from './cupPartitionRepository.js'
import { cupRevisionRecord, decodeStoredCupManifest, openManifest, type CupManifest, type StoredManifest } from './cupManifestRecord.js'
import { isDigest } from '../tracks/trackBackup.js'
import { CUP_CUTOVER_EVIDENCE_ID } from './cupCutoverEvidence.js'
import { CUP_SCHEDULE_LOCK_ID, withCupScheduleLock } from './cupScheduleLock.js'
import { decodeCupHandoff, sameCupHandoff, type CupHandoff } from './cupHandoffIdentity.js'

const GATE_ID = 'lifecycle-v1'
const GATE_KIND = 'weekly-cup-lifecycle'
const WEEK_MS = 7 * 86_400_000

interface PartitionGate {
  readonly cupId: string
  readonly id: typeof GATE_ID
  readonly kind: typeof GATE_KIND
  readonly schemaVersion: 1
  readonly ttl: -1
  readonly revision: string
  readonly effectiveWindow: CupEffectiveWindow
  readonly state: CupLifecycle
  readonly physicsVersion?: string
  readonly recoveryCheckedAt?: number
  readonly outgoingHandoff?: CupHandoff
  readonly incomingHandoff?: CupHandoff
  readonly handoffAcknowledged?: true
  readonly artifactRetentionComplete?: true
}

export interface ObservedCupGate {
  readonly document: PartitionGate
  readonly etag: string
  readonly sessionToken: string
}

function validWindow(window: CupEffectiveWindow): boolean {
  return !!window && Number.isSafeInteger(window.startsAt) && Number.isSafeInteger(window.endsAt) &&
    window.startsAt > 0 && window.startsAt < window.endsAt
}

function handoffMetadata(raw: PartitionGate, week: number) {
  const outgoing = decodeCupHandoff(raw.outgoingHandoff)
  const incoming = decodeCupHandoff(raw.incomingHandoff)
  if (raw.outgoingHandoff !== undefined && (!outgoing || outgoing.week !== week ||
      outgoing.revision !== raw.revision || outgoing.cutoff !== raw.effectiveWindow.endsAt))
    throw new Error('Invalid outgoing Cup handoff.')
  if (raw.incomingHandoff !== undefined && (!incoming || incoming.week + 7 !== week ||
      incoming.nextRevision !== raw.revision || incoming.cutoff !== raw.effectiveWindow.startsAt))
    throw new Error('Invalid incoming Cup handoff.')
  if (raw.handoffAcknowledged !== undefined && (raw.handoffAcknowledged !== true || !outgoing))
    throw new Error('Invalid Cup handoff acknowledgement.')
  return { ...(outgoing ? { outgoingHandoff: outgoing } : {}), ...(incoming ? { incomingHandoff: incoming } : {}),
    ...(raw.handoffAcknowledged ? { handoffAcknowledged: true as const } : {}) }
}

/** Retention may use only the exact, fully drained dedicated closure. */
export function partitionedCupArtifactsFrozen(gate: Pick<PartitionGate, 'state' | 'revision' | 'effectiveWindow'>): boolean {
  const { state, revision, effectiveWindow } = gate
  const closure = state.finalization
  return !!closure && closure.frozenTimes !== undefined && closure.week === state.week &&
    closure.revision === revision && closure.endsAt === effectiveWindow.endsAt && state.writers.length === 0
}

function verifierPin(version: unknown) {
  if (version === undefined) return {}
  if (!isDigest(version)) throw new Error('Invalid partitioned Cup verifier.')
  return { physicsVersion: version }
}

function validateGate(raw: PartitionGate, week: number): PartitionGate {
  const state = decodeCupLifecycle(raw.state)
  const recoveryCheckedAt = raw.recoveryCheckedAt
  if (recoveryCheckedAt !== undefined && (!Number.isSafeInteger(recoveryCheckedAt) || recoveryCheckedAt < 0))
    throw new Error('Invalid partitioned Cup recovery marker.')
  if (raw.cupId !== cupPartitionId(week) || raw.id !== GATE_ID || raw.kind !== GATE_KIND || raw.schemaVersion !== 1 || raw.ttl !== -1 ||
      !isDigest(raw.revision) || !validWindow(raw.effectiveWindow) || !state || state.week !== week)
    throw new Error('Invalid partitioned Cup gate.')
  if (raw.artifactRetentionComplete !== undefined && (raw.artifactRetentionComplete !== true ||
      !partitionedCupArtifactsFrozen({ ...raw, state }))) throw new Error('Invalid Cup artifact retention marker.')
  return { cupId: raw.cupId, id: GATE_ID, kind: GATE_KIND, schemaVersion: 1, ttl: -1, revision: raw.revision,
    effectiveWindow: raw.effectiveWindow, state, ...handoffMetadata(raw, week), ...verifierPin(raw.physicsVersion),
    ...(raw.artifactRetentionComplete ? { artifactRetentionComplete: true as const } : {}),
    ...(recoveryCheckedAt === undefined ? {} : { recoveryCheckedAt }) }
}

export async function readPartitionedCupGate(repository: CupRepository, week: number, sessionToken?: string): Promise<ObservedCupGate | undefined> {
  cupPartitionId(week)
  const observed = await repository.read<PartitionGate>(GATE_ID, sessionToken)
  if (!observed) return
  return { ...observed, document: validateGate(observed.document, week) }
}

export async function readPartitionedCupManifest(config: ApiConfig, week: number): Promise<StoredManifest | undefined> {
  const repository = createCupRepository(config, week)
  const observed = await repository.read<CupManifest>('manifest')
  if (!observed) return
  const manifest = decodeStoredCupManifest({ ...observed.document, _etag: observed.etag }, week)
  const gate = await readPartitionedCupGate(repository, week, observed.sessionToken)
  if (!gate || gate.document.revision !== manifest.revision || !selectionWindow(manifest, gate.document.effectiveWindow))
    throw new Error('Partitioned Cup selection and gate disagree.')
  return manifest
}

interface CupTitleCorrection {
  readonly week: number
  readonly revision: string
  readonly expectedTitle: string
  readonly title: string
}

/** A title is presentation metadata, never part of the certified revision. */
export async function renamePartitionedCup(config: ApiConfig, correction: CupTitleCorrection, now: number): Promise<CupManifest> {
  const { week, revision, expectedTitle, title } = correction
  const repository = createCupRepository(config, week)
  const gate = await readPartitionedCupGate(repository, week)
  if (!gate || gate.document.revision !== revision)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup revision changed. Refresh the Cup.')
  const { startsAt, endsAt } = gate.document.effectiveWindow
  if (now >= startsAt && now < endsAt)
    throw new HttpError(HTTP_STATUS.conflict, 'The active Cup cannot be renamed.')
  const observed = await repository.read<CupManifest>('manifest', gate.sessionToken)
  if (!observed) throw new Error('Missing partitioned Cup selection.')
  const previous = decodeStoredCupManifest({ ...observed.document, _etag: observed.etag }, week)
  if (previous.revision !== revision || !selectionWindow(previous, gate.document.effectiveWindow))
    throw new Error('Partitioned Cup selection and gate disagree.')
  if (cupDisplayTitle(previous) !== expectedTitle)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup title changed. Refresh the calendar.')
  if (title === expectedTitle) return previous
  const { _etag: _, ...manifest } = previous
  const next = { ...manifest, displayTitle: title }
  if (!await repository.commit([
    { kind: 'replace', document: gate.document, etag: gate.etag },
    { kind: 'replace', document: next, etag: observed.etag },
  ])) throw new HttpError(HTTP_STATUS.conflict, 'Cup changed concurrently. Refresh and retry.')
  return next
}

/** Reward edits share the effective publication cutoff and require an unused gate. */
export function scheduledCupRewardEditable(window: CupEffectiveWindow, state: CupLifecycle | undefined, now: number): boolean {
  return Boolean(state && Number.isSafeInteger(now) && now + PARTITION_PUBLICATION_BUFFER_MS < window.startsAt &&
    state.writers.length === 0 && !state.finalization && !state.committed && state.advanceToken === null)
}

function rewardEditCommand(body: Record<string, unknown>) {
  const { week, revision, expectedReward, reward } = body
  if (body.action !== 'edit-podium-reward' || body.confirmed !== true || !isWeeklyCupId(week) || !isDigest(revision) ||
      expectedReward === undefined || reward === undefined)
    throw new HttpError(HTTP_STATUS.badRequest, 'Confirm the exact Cup revision and both reward selections.')
  if (!usesCupPartition(week)) throw new HttpError(HTTP_STATUS.conflict, 'Only future published Cups can change rewards.')
  return { week, revision, expectedReward, reward }
}

function sameCupReward(left: CupReward | null, right: CupReward | null): boolean {
  return left?.skinId === right?.skinId && left?.topRank === right?.topRank
}

function requireEditableRewardGate(gate: ObservedCupGate | undefined, revision: string, now: number): ObservedCupGate {
  if (!gate || gate.document.revision !== revision)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup revision changed. Refresh the calendar.')
  if (!scheduledCupRewardEditable(gate.document.effectiveWindow, gate.document.state, now))
    throw new HttpError(HTTP_STATUS.conflict, 'Only a future, unused Cup can change rewards.')
  return gate
}

function nextScheduledReward(previous: CupManifest, command: ReturnType<typeof rewardEditCommand>): CupManifest {
  const { expectedReward, reward } = command
  if (!validCupRewardOverride(expectedReward, previous.snapshot.car) || !validCupRewardOverride(reward, previous.snapshot.car))
    throw new HttpError(HTTP_STATUS.badRequest, 'Choose a compatible podium skin and rank, or no extra reward.')
  const current = cupExtraReward(previous) ?? null
  if (!sameCupReward(current, expectedReward))
    throw new HttpError(HTTP_STATUS.conflict, 'Cup reward changed. Refresh the calendar.')
  if (sameCupReward(current, reward)) return previous
  return { ...previous, rewardOverride: reward === null ? null : { skinId: reward.skinId, topRank: reward.topRank } }
}

export async function editScheduledCupReward(config: ApiConfig, body: Record<string, unknown>, clock = Date.now): Promise<CupManifest> {
  const command = rewardEditCommand(body)
  await checkPublishedPrize(command.reward)
  return editScheduledPrize(config, command, clock, previous => nextScheduledReward(previous, command))
}

function racerEditCommand(body: Record<string, unknown>) {
  const { week, revision, expectedRacer, racerReward } = body
  if (body.action !== 'edit-racer-reward' || body.confirmed !== true || !isWeeklyCupId(week) || !isDigest(revision) ||
      expectedRacer === undefined || racerReward === undefined || !usesCupPartition(week))
    throw new HttpError(HTTP_STATUS.badRequest, 'Confirm the exact Cup revision and racer selections.')
  try {
    return { week, revision, expected: expectedRacer === null ? null : decodeRacerRef(expectedRacer),
      reward: racerReward === null ? null : decodeRacerRef(racerReward) }
  } catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer selection.') }
}

function nextScheduledRacer(previous: CupManifest, command: ReturnType<typeof racerEditCommand>): CupManifest {
  const { expected, reward } = command
  if (JSON.stringify(previous.racerReward ?? null) !== JSON.stringify(expected))
    throw new HttpError(HTTP_STATUS.conflict, 'Cup racer changed. Refresh the calendar.')
  if (JSON.stringify(previous.racerReward ?? null) === JSON.stringify(reward)) return previous
  const { racerReward: _old, racerAwardDistribution: _distribution, ...manifest } = previous
  return { ...manifest, ...(reward ? { racerReward: reward, racerAwardDistribution: 'pending' as const } : {}) }
}

async function applyScheduledPrize(config: ApiConfig, command: { week: number; revision: string },
  clock: () => number, beforeWrite: () => void, update: (previous: CupManifest) => CupManifest): Promise<CupManifest | undefined> {
  const { week, revision } = command
  const repository = createCupRepository(config, week)
  const gate = requireEditableRewardGate(await readPartitionedCupGate(repository, week), revision, clock())
  const observed = await repository.read<CupManifest>('manifest', gate.sessionToken)
  if (!observed) throw new Error('Missing partitioned Cup selection.')
  const stored = decodeStoredCupManifest({ ...observed.document, _etag: observed.etag }, week)
  if (stored.revision !== revision || !selectionWindow(stored, gate.document.effectiveWindow))
    throw new Error('Partitioned Cup selection and gate disagree.')
  if (!isVerifiedCup(stored.snapshot) || stored.admission !== 'open')
    throw new HttpError(HTTP_STATUS.conflict, 'Only a published, open Cup can change rewards.')
  const { _etag: _, ...previous } = stored
  const next = update(previous)
  if (next === previous) return previous
  requireEditableRewardGate(gate, revision, clock())
  beforeWrite()
  const committed = await repository.commit([
    { kind: 'replace', document: gate.document, etag: gate.etag },
    { kind: 'replace', document: next, etag: observed.etag },
  ])
  return committed ? next : undefined
}

async function editScheduledPrize(config: ApiConfig, command: { week: number; revision: string },
  clock: () => number, update: (previous: CupManifest) => CupManifest): Promise<CupManifest> {
  const next = await withCupScheduleLock(config, { action: 'reward-edit', week: command.week }, (beforeWrite, guard) => {
    if (!guard.tail || guard.tail.week < command.week)
      throw new HttpError(HTTP_STATUS.conflict, 'The target is outside the committed calendar.')
    return applyScheduledPrize(config, command, clock, beforeWrite, update)
  })
  if (!next) throw new HttpError(HTTP_STATUS.conflict, 'Cup changed concurrently. Refresh and retry.')
  return next
}

export async function editScheduledCupRacer(config: ApiConfig, body: Record<string, unknown>, clock = Date.now): Promise<CupManifest> {
  const command = racerEditCommand(body)
  if (command.reward) await requirePublishedRacer(command.reward)
  return editScheduledPrize(config, command, clock, previous => nextScheduledRacer(previous, command))
}

/** Owner submissions still require certification and a future slot outside the buffer. */
export async function initializePartitionedCupSchedule(config: ApiConfig, snapshot: CupSnapshot,
  effectiveWindow: CupEffectiveWindow, now: number, racerReward?: RacerRef): Promise<CupManifest> {
  if (!Number.isSafeInteger(now) || effectiveWindow.startsAt <= now + PARTITION_PUBLICATION_BUFFER_MS)
    throw new HttpError(HTTP_STATUS.conflict, 'Only a future certified Cup can initialize partitioned storage.')
  return createSelection(config, { ...openManifest(snapshot, true),
    ...(racerReward ? { racerReward, racerAwardDistribution: 'pending' as const } : {}) }, effectiveWindow, now)
}

/** The scheduler can only stage built-in courses. No caller-supplied draft,
 * replacement, reward override or unverified scoring can enter this path. */
export async function prepareDefaultCupSelection(config: ApiConfig, week: number, scoring: NonNullable<CupSnapshot['scoring']>) {
  const forecast = defaultWeeklyCup(week)
  const trackIds = await storeOfficialCupCourses(config, forecast.trackIds)
  const manifest = openManifest({ ...forecast, trackIds, scoring }, true)
  return (window: CupEffectiveWindow, now: number, beforeWrite: () => void) => {
    if (!Number.isSafeInteger(now) || now + PARTITION_PUBLICATION_BUFFER_MS < window.startsAt)
      throw new Error('Automatic Cup is outside its scheduling window.')
    return createSelection(config, manifest, window, now, beforeWrite)
  }
}

/** A prolonged outage can leave a gap older than the active week. Admit no
 * races into that gap and let ordinary recovery freeze the actual standings. */
function initialSelectionState(manifest: CupManifest, endsAt: number, now: number): CupLifecycle {
  const week = manifest.snapshot.week
  const state = newCupLifecycle(week)
  if (now < endsAt) return state
  const closed = beginCupFinalization(state, { week, revision: manifest.revision, endsAt }, now)
  if (!closed) throw new Error('Could not close the missed Cup window.')
  return closed
}

async function createSelection(config: ApiConfig, manifest: CupManifest, effectiveWindow: CupEffectiveWindow, now: number,
  beforeWrite?: () => void): Promise<CupManifest> {
  const week = manifest.snapshot.week
  if (!isVerifiedCup(manifest.snapshot) || !selectionWindow(manifest, effectiveWindow))
    throw new HttpError(HTTP_STATUS.conflict, 'Invalid verified Cup selection or effective window.')
  const gate: PartitionGate = { cupId: cupPartitionId(week), id: GATE_ID, kind: GATE_KIND, schemaVersion: 1, ttl: -1,
    revision: manifest.revision, effectiveWindow, state: initialSelectionState(manifest, effectiveWindow.endsAt, now) }
  const repository = createCupRepository(config, week)
  beforeWrite?.()
  if (!await repository.commit([
    { kind: 'create', document: manifest },
    { kind: 'create', document: cupRevisionRecord(manifest) },
    { kind: 'create', document: gate },
  ])) throw new HttpError(HTTP_STATUS.conflict, 'Partitioned Cup already exists. Reload its selection.')
  return manifest
}

/** One gate CAS fences every participant mutation in the same transaction.
 * Only a definitive conflict may be replanned; ambiguous commits propagate. */
export function commitPartitionedCupMutation(repository: CupRepository, observed: ObservedCupGate,
  state: CupLifecycle, writes: readonly CupWrite[]): Promise<boolean> {
  const next = validateGate({ ...observed.document, state }, observed.document.state.week)
  if (writes.some(write => protectedIdentity(write.kind === 'delete' || write.kind === 'patch' ? write.id : write.document.id)))
    throw new Error('Participant transaction cannot modify Cup selection or gate.')
  return repository.commit([{ kind: 'replace', document: next, etag: observed.etag }, ...writes])
}

type CalendarChange = Partial<Pick<PartitionGate, 'effectiveWindow' | 'outgoingHandoff' | 'incomingHandoff' | 'handoffAcknowledged'>>

/** Calendar edits share the same gate CAS as proof admission. Authorization
 * is irreversible; later participant/closure writes retain both handoffs. */
export function commitPartitionedCalendarChange(repository: CupRepository, observed: ObservedCupGate, change: CalendarChange) {
  const previous = observed.document
  const next = validateGate({ ...previous, ...change }, previous.state.week)
  const shifted = isIncomingCascade(previous, next)
  if ((previous.outgoingHandoff && !sameCupHandoff(next.outgoingHandoff, previous.outgoingHandoff)) ||
      (previous.incomingHandoff && !sameCupHandoff(next.incomingHandoff, previous.incomingHandoff) && !shifted) ||
      (previous.handoffAcknowledged && !next.handoffAcknowledged))
    throw new Error('Cannot revoke a committed Cup handoff.')
  if (next.effectiveWindow.startsAt !== previous.effectiveWindow.startsAt &&
      next.incomingHandoff?.originalEnd !== previous.effectiveWindow.startsAt)
    throw new Error('Cup start change requires predecessor authorization.')
  if (next.effectiveWindow.endsAt !== previous.effectiveWindow.endsAt && !shifted &&
      next.outgoingHandoff?.originalEnd !== previous.effectiveWindow.endsAt)
    throw new Error('Cup cutoff change requires durable successor identity.')
  return repository.commit([{ kind: 'replace', document: next, etag: observed.etag }])
}

/** Only a full future window can inherit a new predecessor cutoff. A
 * shortened or finalized gate must never be rewritten by propagation. */
function isIncomingCascade(previous: PartitionGate, next: PartitionGate): boolean {
  const incoming = next.incomingHandoff
  return !!incoming?.cascade && !previous.outgoingHandoff && !previous.state.finalization &&
    !previous.state.committed && previous.state.advanceToken === null && previous.state.writers.length === 0 &&
    incoming.originalEnd === previous.effectiveWindow.startsAt &&
    next.effectiveWindow.startsAt === incoming.cutoff &&
    next.effectiveWindow.endsAt === incoming.cutoff + WEEK_MS &&
    next.effectiveWindow.endsAt < previous.effectiveWindow.endsAt
}

function selectionWindow(manifest: CupManifest, effectiveWindow: CupEffectiveWindow) {
  return decodeWeeklyCupConfiguration({ schemaVersion: 1, source: 'published', revision: manifest.revision,
    snapshot: manifest.snapshot, effectiveWindow, calendarAdjusted: true })?.effectiveWindow
}

function protectedIdentity(id: string): boolean {
  return id === GATE_ID || id === CUP_SCHEDULE_LOCK_ID || id === CUP_CUTOVER_EVIDENCE_ID || id === 'manifest' || id.startsWith('revision:')
}
