import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { displacedCupParticipation } from '../cups/cupAccountChoice.js'
import { deletionJobId } from '../account/accountDeletionContract.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { admitEmailCupParticipation } from './emailBinding.js'
import { readGuestIdentity, replaceGuestIdentity } from './identityStore.js'
import { ArchiveOwnerDeleting, archiveReplacedOwner } from './accountArchive.js'
import { auditLegacyFootprint } from './legacyFootprintAudit.js'
import { readCurrentPartitionItem, transientPartitionFence } from '../infrastructure/partitionSessionFence.js'
import { writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'

const BINDING_ID = 'google-identity'
const RETRIES = 3
const REPLACEMENT_RETRIES = 5

type CupParticipation = { week: number; owner: string }

type Replacement = {
  previousOwner: string
  retainedLegacyOwner?: string
}
interface GoogleBinding {
  id: typeof BINDING_ID
  userId: string
  playerId: string
  state: 'legacy' | 'pending' | 'committing' | 'bound' | 'retired' | 'replacing' | 'replacementReserved' | 'replacementAborting'
  replacement?: Replacement
  priorReplacement?: Replacement
  cupParticipation?: CupParticipation
  _etag: string
}
type UnstoredBinding = Omit<GoogleBinding, '_etag'>

/** Must prove no legacy ownership and exclude concurrent legacy writes.
 * An empty or incomplete cross-container scan does not satisfy this contract. */
export type AssertUnclaimedGoogleSubject = (subject: string) => Promise<void>

function validReplacement(value: Replacement | undefined, subject: string, target: string): boolean {
  if (!value || typeof value !== 'object') return false
  const previous = value.previousOwner
  return typeof previous === 'string' && previous !== target &&
    (previous === subject || /^guest_[a-f0-9]{32}$/.test(previous)) &&
    (value.retainedLegacyOwner === undefined || value.retainedLegacyOwner === subject)
}

function replacementPhase(state: GoogleBinding['state']): boolean {
  return state === 'replacing' || state === 'replacementReserved' || state === 'replacementAborting'
}

function validReplacementPhase(row: GoogleBinding, subject: string): boolean {
  if (!row.replacement || !validReplacement(row.replacement, subject, row.playerId)) return false
  return row.priorReplacement === undefined || validReplacement(row.priorReplacement, subject, row.replacement.previousOwner)
}

function validCupParticipation(value: CupParticipation, subject: string): boolean {
  return !!value && isWeeklyCupId(value.week) && isPlayerId(value.owner) &&
    (value.owner === subject || value.owner.startsWith('guest_'))
}

function bindingValid(row: GoogleBinding, subject: string): boolean {
  if (row.id !== BINDING_ID || row.userId !== subject || typeof row._etag !== 'string' || !row._etag) return false
  if (row.cupParticipation !== undefined && !validCupParticipation(row.cupParticipation, subject)) return false
  if (row.state === 'legacy') return row.playerId === subject && !row.replacement && !row.priorReplacement &&
    (!row.cupParticipation || row.cupParticipation.owner === subject)
  if (!/^guest_[a-f0-9]{32}$/.test(row.playerId)) return false
  if (replacementPhase(row.state)) return validReplacementPhase(row, subject)
  if (row.priorReplacement !== undefined) return false
  if (row.state === 'bound' || row.state === 'retired')
    return row.replacement === undefined || validReplacement(row.replacement, subject, row.playerId)
  return (row.state === 'pending' || row.state === 'committing') && row.replacement === undefined
}

async function readBinding(config: ApiConfig, subject: string): Promise<GoogleBinding | null> {
  const container = cosmosContainer(config, 'players')
  try {
    const { resource } = await readCurrentPartitionItem<GoogleBinding>(container, 'userId', subject, BINDING_ID)
    if (resource) {
      if (!bindingValid(resource, subject)) throw new Error('Invalid Google identity binding.')
      return resource
    }
  } catch (error) {
    if (!isNotFoundError(error)) throw error
  }
  const { resource } = await withCosmosRetry(() => container.read())
  if (!resource) throw new Error('Player identity container unavailable.')
  return null
}

async function createBinding(config: ApiConfig, row: UnstoredBinding): Promise<boolean> {
  try {
    await cosmosContainer(config, 'players').items.create(row)
    return true
  } catch (error) {
    if (isConflictError(error)) return false
    throw error
  }
}

async function writeBinding(config: ApiConfig, binding: GoogleBinding, row: UnstoredBinding): Promise<boolean> {
  try {
    await cosmosContainer(config, 'players').item(BINDING_ID, binding.userId).replace(
      row, { accessCondition: { type: 'IfMatch', condition: binding._etag } })
    return true
  } catch (error) {
    if (isNotFoundError(error) || isPreconditionFailedError(error)) return false
    throw error
  }
}

async function transitionBinding(config: ApiConfig, binding: GoogleBinding, state: GoogleBinding['state'], playerId = binding.playerId): Promise<boolean> {
  const { _etag, ...row } = binding
  return writeBinding(config, binding, { ...row, state, playerId })
}

async function assertNoLegacyEvidence(config: ApiConfig, subject: string, retainedLegacyOwner?: string): Promise<void> {
  if (await auditLegacyFootprint(config, subject) === 'existing' && retainedLegacyOwner !== subject)
    throw new HttpError(HTTP_STATUS.conflict, 'Google identity has existing account data. Contact support.')
}

/** Numeric sessions never gain a linked guest owner. */
export async function admitLegacyGoogleSession(config: ApiConfig, subject: string): Promise<void> {
  if (!/^[0-9]{1,128}$/.test(subject)) throw new HttpError(HTTP_STATUS.unauthorized, 'Invalid Google identity.')
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const binding = await readBinding(config, subject)
    if (!binding) {
      if (await createBinding(config, { id: BINDING_ID, userId: subject, playerId: subject, state: 'legacy' })) return
    } else if (binding.state === 'legacy') return
    else if (binding.state === 'pending') {
      if (await transitionBinding(config, binding, 'legacy', subject)) return
    } else throw new HttpError(HTTP_STATUS.conflict, 'Google identity is unavailable.')
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Google identity changed. Retry.')
}

async function resolveLinkedBinding(config: ApiConfig, binding: GoogleBinding, subject: string, beforeCreate?: (subject: string) => Promise<void>): Promise<string | undefined> {
  if (binding.state === 'replacing' || binding.state === 'replacementReserved' || binding.state === 'replacementAborting') return finishReplacement(config, binding)
  if (binding.state === 'retired') throw new HttpError(HTTP_STATUS.conflict, 'Google identity is unavailable.')
  const guest = await readGuestIdentity(config, binding.playerId)
  if (binding.state === 'committing' && (!guest || (guest.kind === 'guest' && guest.state === 'purging'))) {
    await beforeCreate?.(subject)
    return await transitionBinding(config, binding, 'legacy', subject) ? subject : undefined
  }
  if (!guest || guest.linkSubject !== subject ||
      (guest.kind === 'registered' ? guest.state !== 'active' : guest.state !== 'linking'))
    throw new HttpError(HTTP_STATUS.conflict, 'Google identity is being linked.')
  await assertNoLegacyEvidence(config, subject, binding.replacement?.retainedLegacyOwner)
  if (guest.kind === 'guest') {
    const { _etag, ...row } = guest
    if (!await replaceGuestIdentity(config, { ...row, kind: 'registered', state: 'active' }, _etag)) return undefined
  }
  return binding.state === 'bound' || await transitionBinding(config, binding, 'bound') ? binding.playerId : undefined
}

/** Requires freshly verified Google proof; never call with a device token alone. */
export async function reserveLegacyGoogleOwner(config: ApiConfig, subject: string, beforeCreate?: (subject: string) => Promise<void>): Promise<string> {
  if (!/^[0-9]{1,128}$/.test(subject)) throw new HttpError(HTTP_STATUS.unauthorized, 'Invalid Google identity.')
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const binding = await readBinding(config, subject)
    if (!binding || binding.state === 'pending') {
      await beforeCreate?.(subject)
      const claimed = binding ? await transitionBinding(config, binding, 'legacy', subject) :
        await createBinding(config, { id: BINDING_ID, userId: subject, playerId: subject, state: 'legacy' })
      if (claimed) return subject
      continue
    }
    if (binding.state === 'legacy') return subject
    const owner = await resolveLinkedBinding(config, binding, subject, beforeCreate)
    if (owner) return owner
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Google identity changed. Retry.')
}

function requireCupBinding(binding: GoogleBinding | null, owner: string): GoogleBinding {
  if (!binding || binding.playerId !== owner || (binding.state !== 'legacy' && binding.state !== 'bound'))
    throw new HttpError(HTTP_STATUS.conflict, 'Your account changed. Sign in again before entering the Weekly Cup.')
  return binding
}

function needsCupClaim(previous: CupParticipation | undefined, owner: string, week: number, enter: boolean): boolean {
  if (previous?.week === week && previous.owner !== owner)
    throw new HttpError(HTTP_STATUS.conflict, 'Your previous profile entered this Weekly Cup. You can enter the next Cup.')
  if (previous && previous.week > week) throw new HttpError(HTTP_STATUS.conflict, 'This Weekly Cup has ended.')
  return enter && previous?.week !== week
}

/** Claim competition for the active binding before any weekly Cup write.
 * This CAS shares the same ETag as replacement and preserves earlier entries
 * when the two operations race. Repeat admission by the same owner is read-only. */
export async function admitGoogleCupParticipation(config: ApiConfig, owner: string, week: number, enter = true): Promise<void> {
  if (!isPlayerId(owner) || !isWeeklyCupId(week)) throw new Error('Invalid Cup participation address.')
  let subject: string | undefined = owner
  if (owner.startsWith('guest_')) {
    const identity = await readGuestIdentity(config, owner)
    subject = identity?.kind === 'registered' && identity.state === 'active' ? identity.linkSubject : undefined
    if (subject && identity?.linkProvider === 'email')
      return admitEmailCupParticipation(config, subject, owner, week, enter)
  }
  if (!subject) throw new HttpError(HTTP_STATUS.conflict, 'Sign in again before entering the Weekly Cup.')
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const binding = requireCupBinding(await readBinding(config, subject), owner)
    if (!needsCupClaim(binding.cupParticipation, owner, week, enter)) return
    const { _etag, ...row } = binding
    if (await writeBinding(config, binding, { ...row, cupParticipation: { week, owner } })) return
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Weekly Cup participation changed. Retry.')
}

async function reserveGuest(config: ApiConfig, userId: string, subject: string) {
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const identity = await readGuestIdentity(config, userId)
    if (!identity) throw new HttpError(HTTP_STATUS.unauthorized, 'Guest identity unavailable.')
    if (identity.linkSubject === subject &&
        ((identity.kind === 'guest' && identity.state === 'linking') ||
         (identity.kind === 'registered' && identity.state === 'active'))) return identity
    if (identity.kind !== 'guest' || identity.state !== 'active')
      throw new HttpError(HTTP_STATUS.conflict, 'Guest identity changed.')
    const { _etag, ...row } = identity
    if (await replaceGuestIdentity(config, { ...row, state: 'linking', linkSubject: subject }, _etag)) continue
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Guest identity changed. Retry.')
}

/** Reserve the target before claiming the archival phase. */
async function reserveReplacement(config: ApiConfig, binding: GoogleBinding): Promise<void> {
  try {
    await reserveGuest(config, binding.playerId, binding.userId)
  } catch (error) {
    if (error instanceof HttpError && await targetDefinitelyUnavailable(config, binding))
      await restoreUnreservedBinding(config, binding)
    throw error
  }
  if (!await transitionBinding(config, binding, 'replacementReserved'))
    await releaseStaleReservation(config, binding)
}

async function archiveReplacement(config: ApiConfig, binding: GoogleBinding, replacement: Replacement): Promise<boolean> {
  try {
    await archiveReplacedOwner(config, replacement.previousOwner, binding.userId, binding.playerId)
    return true
  } catch (error) {
    if (!(error instanceof ArchiveOwnerDeleting)) throw error
    const previous = await readGuestIdentity(config, replacement.previousOwner)
    if (previous?.kind !== 'registered' || previous.state !== 'purging' || previous.linkSubject !== binding.userId)
      throw error
    await transitionBinding(config, binding, 'replacementAborting')
    return false
  }
}

async function commitReplacement(config: ApiConfig, binding: GoogleBinding, replacement: Replacement): Promise<string | undefined> {
  const target = await readGuestIdentity(config, binding.playerId)
  if (!target || target.linkSubject !== binding.userId ||
      (target.kind === 'guest' ? target.state !== 'linking' : target.state !== 'active'))
    throw new HttpError(HTTP_STATUS.conflict, 'Replacement target changed.')
  await assertNoLegacyEvidence(config, binding.userId, replacement.retainedLegacyOwner)
  const week = await displacedCupParticipation(config, replacement.previousOwner, Date.now(), binding.cupParticipation?.week)
  if (!await archiveReplacement(config, binding, replacement)) return undefined
  if (target.kind === 'guest') {
    const { _etag, ...row } = target
    if (!await replaceGuestIdentity(config, { ...row, kind: 'registered', state: 'active' }, _etag)) return undefined
  }
  const { _etag, priorReplacement: _prior, ...row } = binding
  const cupParticipation = week === undefined ? row.cupParticipation : { week, owner: replacement.previousOwner }
  return await writeBinding(config, binding, { ...row, state: 'bound', ...(cupParticipation ? { cupParticipation } : {}) }) ? binding.playerId : undefined
}

async function finishReplacement(config: ApiConfig, binding: GoogleBinding): Promise<string | undefined> {
  if (!binding.replacement) throw new Error('Invalid replacement intent.')
  if (binding.state === 'replacementAborting') {
    await abortReplacement(config, binding)
    throw new HttpError(HTTP_STATUS.conflict, 'The existing account is being deleted. Restart sign-in.')
  }
  if (binding.state === 'replacing') {
    await reserveReplacement(config, binding)
    return undefined
  }
  if (binding.state !== 'replacementReserved') throw new Error('Invalid replacement phase.')
  return commitReplacement(config, binding, binding.replacement)
}

/** An old replacing worker may reserve after an abort released the target.
 * Reconcile only when this binding no longer owns the reservation. */
async function releaseStaleReservation(config: ApiConfig, binding: GoogleBinding): Promise<void> {
  const current = await readBinding(config, binding.userId)
  if (current && current.playerId === binding.playerId &&
      (current.state === 'replacing' || current.state === 'replacementReserved' || current.state === 'bound')) return
  await releaseTarget(config, binding)
}

async function releaseTarget(config: ApiConfig, binding: GoogleBinding): Promise<void> {
  const target = await readGuestIdentity(config, binding.playerId)
  if (target?.kind !== 'guest' || target.state !== 'linking' || target.linkSubject !== binding.userId) return
  const { _etag, linkSubject: _subject, ...row } = target
  await replaceGuestIdentity(config, { ...row, state: 'active' }, _etag)
}

async function targetDefinitelyUnavailable(config: ApiConfig, binding: GoogleBinding): Promise<boolean> {
  const target = await readGuestIdentity(config, binding.playerId)
  return !target || target.state === 'purging' || target.state === 'archived' ||
    (target.kind === 'registered' && target.linkSubject !== binding.userId)
}

/** Read ownership without creating a binding for an unused Google subject. */
export async function existingGoogleOwner(config: ApiConfig, subject: string, guestId: string): Promise<string | undefined> {
  if (!/^[0-9]{1,128}$/.test(subject) || !/^guest_[a-f0-9]{32}$/.test(guestId))
    throw new HttpError(HTTP_STATUS.unauthorized, 'Invalid account identity.')
  const binding = await readBinding(config, subject)
  if (!binding) {
    if (await auditLegacyFootprint(config, subject) !== 'existing') return undefined
    return reserveLegacyGoogleOwner(config, subject)
  }
  if (binding.state === 'legacy') return subject
  if ((binding.state === 'replacing' || binding.state === 'replacementReserved' || binding.state === 'replacementAborting') && binding.playerId === guestId) return binding.replacement?.previousOwner
  if (binding.playerId === guestId && (binding.state === 'pending' || binding.state === 'committing' || binding.state === 'bound'))
    return binding.replacement?.previousOwner
  if (binding.state !== 'bound') throw new HttpError(HTTP_STATUS.conflict, 'Google identity is unavailable.')
  return resolveLinkedBinding(config, binding, subject)
}

function replacementIntent(binding: GoogleBinding, target: string): UnstoredBinding {
  const previousOwner = binding.playerId
  const retainedLegacyOwner = previousOwner === binding.userId ? binding.userId : binding.replacement?.retainedLegacyOwner
  const replacement: Replacement = retainedLegacyOwner ? { previousOwner, retainedLegacyOwner } : { previousOwner }
  const { _etag, replacement: priorReplacement, ...row } = binding
  return { ...row, state: 'replacing', playerId: target, replacement, ...(priorReplacement ? { priorReplacement } : {}) }
}

/** A target that cannot be reserved has not been archived. Restore the original
 * binding only if its original registered identity remains active. */
async function restoreUnreservedBinding(config: ApiConfig, binding: GoogleBinding): Promise<void> {
  const previous = binding.replacement?.previousOwner
  if (!previous) throw new Error('Invalid replacement intent.')
  if (previous !== binding.userId) {
    const identity = await readGuestIdentity(config, previous)
    if (identity?.kind !== 'registered' || identity.state !== 'active' || identity.linkSubject !== binding.userId) return
  }
  await requireAccountNotDeleting(config, previous)
  await restoreOriginalBinding(config, binding)
}

async function restoreOriginalBinding(config: ApiConfig, binding: GoogleBinding): Promise<boolean> {
  const previous = binding.replacement?.previousOwner
  if (!previous) throw new Error('Invalid replacement intent.')
  const { _etag, replacement: _intent, priorReplacement, ...row } = binding
  return writeBinding(config, binding, {
    ...row, state: previous === binding.userId ? 'legacy' : 'bound', playerId: previous,
    ...(priorReplacement ? { replacement: priorReplacement } : {}),
  })
}

/** The deletion marker and purging identity prevent any concurrent archive
 * from succeeding. Persist the abort before releasing the target. */
async function abortReplacement(config: ApiConfig, binding: GoogleBinding): Promise<void> {
  const previous = binding.replacement?.previousOwner
  if (!previous || previous === binding.userId) throw new Error('Invalid replacement abort.')
  const incumbent = await readGuestIdentity(config, previous)
  if (incumbent?.kind !== 'registered' || incumbent.state !== 'purging' || incumbent.linkSubject !== binding.userId)
    throw new Error('Replacement abort requires a purging incumbent.')
  const target = await readGuestIdentity(config, binding.playerId)
  if (target?.kind === 'registered') throw new Error('Replacement target already registered.')
  if (target?.kind === 'guest' && target.state === 'linking' && target.linkSubject === binding.userId) {
    const { _etag, linkSubject: _subject, ...row } = target
    if (!await replaceGuestIdentity(config, { ...row, state: 'active' }, _etag)) return
  }
  await restoreOriginalBinding(config, binding)
}

async function claimReplacement(config: ApiConfig, binding: GoogleBinding, guestId: string): Promise<boolean> {
  const row = replacementIntent(binding, guestId)
  if (binding.state !== 'legacy') return writeBinding(config, binding, row)
  // The numeric owner and its Google binding share a partition. Exclude a
  // deletion marker in the same transaction as the binding CAS.
  return writePlayerOwnerBatch(config, binding.userId, [
    ...transientPartitionFence('userId', binding.userId, deletionJobId),
    { operationType: 'Replace', id: BINDING_ID, ifMatch: binding._etag, resourceBody: row },
  ])
}

async function beginReplacement(config: ApiConfig, binding: GoogleBinding, guestId: string, existingId: string): Promise<void> {
  if ((binding.state !== 'legacy' && binding.state !== 'bound') || binding.playerId !== existingId)
    throw new HttpError(HTTP_STATUS.conflict, 'Google identity changed. Retry.')
  await requireAccountNotDeleting(config, existingId)
  if (binding.state === 'bound') await resolveLinkedBinding(config, binding, binding.userId)
  await claimReplacement(config, binding, guestId)
}

async function resumeReplacement(config: ApiConfig, binding: GoogleBinding, guestId: string, existingId: string): Promise<string | undefined> {
  if (binding.playerId !== guestId || binding.replacement?.previousOwner !== existingId)
    throw new HttpError(HTTP_STATUS.conflict, 'Google identity changed. Retry.')
  return finishReplacement(config, binding)
}

/** Requires freshly verified Google proof and authenticated target guest.
 * The caller must compare the explicitly selected incumbent with existingGoogleOwner. */
export async function replaceGoogleOwner(config: ApiConfig, subject: string, guestId: string, existingId: string): Promise<string> {
  if (!/^[0-9]{1,128}$/.test(subject) || !/^guest_[a-f0-9]{32}$/.test(guestId) || existingId === guestId)
    throw new HttpError(HTTP_STATUS.unauthorized, 'Invalid account identity.')
  for (let attempt = 0; attempt < REPLACEMENT_RETRIES; attempt++) {
    const binding = await readBinding(config, subject)
    if (!binding) throw new HttpError(HTTP_STATUS.conflict, 'Google identity changed. Retry.')
    if (binding.state === 'bound' && binding.playerId === guestId && binding.replacement?.previousOwner === existingId)
      return guestId
    if (binding.state === 'replacing' || binding.state === 'replacementReserved' || binding.state === 'replacementAborting') {
      const owner = await resumeReplacement(config, binding, guestId, existingId)
      if (owner) return owner
    } else {
      await beginReplacement(config, binding, guestId, existingId)
    }
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Google identity changed. Retry.')
}

async function reserveBinding(config: ApiConfig, userId: string, subject: string) {
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const binding = await readBinding(config, subject)
    if (binding) {
      if (binding.playerId === userId && (binding.state === 'pending' || binding.state === 'committing' || binding.state === 'bound')) return binding
      throw new HttpError(HTTP_STATUS.conflict, 'Google identity already belongs to another account.')
    }
    if (await createBinding(config, { id: BINDING_ID, userId: subject, playerId: userId, state: 'pending' })) continue
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Google identity changed. Retry.')
}

async function auditPending(config: ApiConfig, binding: GoogleBinding, assertUnclaimed: AssertUnclaimedGoogleSubject) {
  try { await assertUnclaimed(binding.userId) }
  catch (error) {
    if (error instanceof HttpError && error.status === HTTP_STATUS.conflict)
      await transitionBinding(config, binding, 'legacy', binding.userId)
    throw error
  }
}

/** The caller must authenticate the guest and separately verify Google proof. */
export async function linkGuestGoogleIdentity(config: ApiConfig, userId: string, subject: string, assertUnclaimed: AssertUnclaimedGoogleSubject) {
  if (!/^guest_[a-f0-9]{32}$/.test(userId) || !/^[0-9]{1,128}$/.test(subject))
    throw new HttpError(HTTP_STATUS.unauthorized, 'Invalid account identity.')
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const binding = await reserveBinding(config, userId, subject)
    if (binding.state === 'pending') {
      await auditPending(config, binding, assertUnclaimed)
      if (await transitionBinding(config, binding, 'committing')) continue
      continue
    }
    // Keep a committing reservation on collision. Reconciliation must first
    // quiesce competing link attempts and inspect both durable identities.
    await assertUnclaimed(subject)
    const identity = await reserveGuest(config, userId, subject)
    if (identity.kind === 'guest') {
      const { _etag, ...row } = identity
      if (!await replaceGuestIdentity(config, { ...row, kind: 'registered', state: 'active' }, _etag)) continue
    }
    if (binding.state === 'bound' || await transitionBinding(config, binding, 'bound'))
      return { userId, kind: 'registered' as const }
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Google identity changed. Retry.')
}

/** Keep the subject permanently reserved after linked-account deletion. */
export async function retireGoogleBinding(config: ApiConfig, subject: string, owner: string): Promise<void> {
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const binding = await readBinding(config, subject)
    if (!binding || binding.playerId !== owner || !['bound', 'retired'].includes(binding.state))
      throw new Error('Google identity cannot be retired safely.')
    if (binding.state === 'retired' || await transitionBinding(config, binding, 'retired')) return
  }
  throw new Error('Google identity retirement changed concurrently.')
}
