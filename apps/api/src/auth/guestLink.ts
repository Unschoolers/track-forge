import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { readGuestIdentity, replaceGuestIdentity } from './identityStore.js'

const BINDING_ID = 'google-identity'
const RETRIES = 3

interface GoogleBinding {
  id: typeof BINDING_ID
  userId: string
  playerId: string
  state: 'legacy' | 'pending' | 'bound'
  _etag: string
}
type UnstoredBinding = Omit<GoogleBinding, '_etag'>

/** Must prove no legacy ownership and exclude concurrent legacy writes.
 * An empty or incomplete cross-container scan does not satisfy this contract. */
export type AssertUnclaimedGoogleSubject = (subject: string) => Promise<void>

function bindingValid(row: GoogleBinding, subject: string): boolean {
  return row.id === BINDING_ID && row.userId === subject && typeof row._etag === 'string' && row._etag.length > 0 &&
    ((row.state === 'legacy' && row.playerId === subject) ||
     ((row.state === 'pending' || row.state === 'bound') && /^guest_[a-f0-9]{32}$/.test(row.playerId)))
}

async function readBinding(config: ApiConfig, subject: string): Promise<GoogleBinding | null> {
  const container = cosmosContainer(config, 'players')
  try {
    const { resource } = await withCosmosRetry(() => container.item(BINDING_ID, subject).read<GoogleBinding>())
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

async function bindGoogle(config: ApiConfig, binding: GoogleBinding): Promise<boolean> {
  const { _etag, ...row } = binding
  try {
    await cosmosContainer(config, 'players').item(BINDING_ID, binding.userId).replace(
      { ...row, state: 'bound' }, { accessCondition: { type: 'IfMatch', condition: _etag } })
    return true
  } catch (error) {
    if (isNotFoundError(error) || isPreconditionFailedError(error)) return false
    throw error
  }
}

/** Serialize a first Google sign-in against guest linking. Every Google auth
 * path must use this before issuing credentials or admitting a legacy write. */
export async function reserveLegacyGoogleOwner(config: ApiConfig, subject: string): Promise<string> {
  if (!/^[0-9]{1,128}$/.test(subject)) throw new HttpError(HTTP_STATUS.unauthorized, 'Invalid Google identity.')
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const binding = await readBinding(config, subject)
    if (!binding) {
      if (await createBinding(config, { id: BINDING_ID, userId: subject, playerId: subject, state: 'legacy' })) return subject
      continue
    }
    if (binding.state === 'legacy') return subject
    if (binding.state !== 'bound') throw new HttpError(HTTP_STATUS.conflict, 'Google identity is being linked.')
    const guest = await readGuestIdentity(config, binding.playerId)
    if (!guest || guest.kind !== 'registered' || guest.state !== 'active' || guest.linkSubject !== subject)
      throw new Error('Google identity binding is inconsistent.')
    return binding.playerId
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

async function releaseGuest(config: ApiConfig, userId: string, subject: string): Promise<void> {
  const current = await readGuestIdentity(config, userId)
  if (!current || current.kind !== 'guest' || current.state !== 'linking' || current.linkSubject !== subject) return
  const { _etag, linkSubject: _linkSubject, ...row } = current
  await replaceGuestIdentity(config, { ...row, state: 'active' }, _etag)
}

async function reserveBinding(config: ApiConfig, userId: string, subject: string, assertUnclaimed: AssertUnclaimedGoogleSubject) {
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const binding = await readBinding(config, subject)
    if (binding) {
      if (binding.playerId === userId && (binding.state === 'pending' || binding.state === 'bound')) return binding
      await releaseGuest(config, userId, subject)
      throw new HttpError(HTTP_STATUS.conflict, 'Google identity already belongs to another account.')
    }
    // Do not release the guest on an uncertain failure: a concurrent retry
    // may already have created a reservation in the other partition.
    await assertUnclaimed(subject)
    if (await createBinding(config, { id: BINDING_ID, userId: subject, playerId: userId, state: 'pending' })) continue
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Google identity changed. Retry.')
}

/** Internal only. Caller must authenticate the device session and verify Google
 * proof independently. Do not expose until admission and legacy ownership are
 * proven for all historical data and all Google authentication paths. */
export async function linkGuestGoogleIdentity(config: ApiConfig, userId: string, subject: string, assertUnclaimed: AssertUnclaimedGoogleSubject) {
  if (!/^guest_[a-f0-9]{32}$/.test(userId) || !/^[0-9]{1,128}$/.test(subject))
    throw new HttpError(HTTP_STATUS.unauthorized, 'Invalid account identity.')
  await reserveGuest(config, userId, subject)
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const binding = await reserveBinding(config, userId, subject, assertUnclaimed)
    const identity = await reserveGuest(config, userId, subject)
    if (identity.kind === 'guest') {
      const { _etag, ...row } = identity
      if (!await replaceGuestIdentity(config, { ...row, kind: 'registered', state: 'active' }, _etag)) continue
    }
    if (binding.state === 'bound' || await bindGoogle(config, binding))
      return { userId, kind: 'registered' as const }
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Google identity changed. Retry.')
}
