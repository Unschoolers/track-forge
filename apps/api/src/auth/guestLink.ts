import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { readGuestIdentity, replaceGuestIdentity } from './identityStore.js'
import { auditLegacyFootprint } from './legacyFootprintAudit.js'
import { readCurrentPartitionItem } from '../infrastructure/partitionSessionFence.js'

const BINDING_ID = 'google-identity'
const RETRIES = 3

interface GoogleBinding {
  id: typeof BINDING_ID
  userId: string
  playerId: string
  state: 'legacy' | 'pending' | 'committing' | 'bound' | 'retired'
  _etag: string
}
type UnstoredBinding = Omit<GoogleBinding, '_etag'>

/** Must prove no legacy ownership and exclude concurrent legacy writes.
 * An empty or incomplete cross-container scan does not satisfy this contract. */
export type AssertUnclaimedGoogleSubject = (subject: string) => Promise<void>

function bindingValid(row: GoogleBinding, subject: string): boolean {
  return row.id === BINDING_ID && row.userId === subject && typeof row._etag === 'string' && row._etag.length > 0 &&
    ((row.state === 'legacy' && row.playerId === subject) ||
     ((row.state === 'pending' || row.state === 'committing' || row.state === 'bound' || row.state === 'retired') && /^guest_[a-f0-9]{32}$/.test(row.playerId)))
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

async function transitionBinding(config: ApiConfig, binding: GoogleBinding, state: GoogleBinding['state'], playerId = binding.playerId): Promise<boolean> {
  const { _etag, ...row } = binding
  try {
    await cosmosContainer(config, 'players').item(BINDING_ID, binding.userId).replace(
      { ...row, state, playerId }, { accessCondition: { type: 'IfMatch', condition: _etag } })
    return true
  } catch (error) {
    if (isNotFoundError(error) || isPreconditionFailedError(error)) return false
    throw error
  }
}

async function assertNoLegacyEvidence(config: ApiConfig, subject: string): Promise<void> {
  if (await auditLegacyFootprint(config, subject) === 'existing')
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
  if (binding.state === 'retired') throw new HttpError(HTTP_STATUS.conflict, 'Google identity is unavailable.')
  const guest = await readGuestIdentity(config, binding.playerId)
  if (binding.state === 'committing' && (!guest || (guest.kind === 'guest' && guest.state === 'purging'))) {
    await beforeCreate?.(subject)
    return await transitionBinding(config, binding, 'legacy', subject) ? subject : undefined
  }
  if (!guest || guest.linkSubject !== subject ||
      (guest.kind === 'registered' ? guest.state !== 'active' : guest.state !== 'linking'))
    throw new HttpError(HTTP_STATUS.conflict, 'Google identity is being linked.')
  await assertNoLegacyEvidence(config, subject)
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
