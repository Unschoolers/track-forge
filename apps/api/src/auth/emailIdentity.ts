import { randomBytes } from 'node:crypto'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError } from '../infrastructure/cosmosErrors.js'
import type { AccountCreationAdmission } from './accountCreationPolicy.js'
import { createEmailBinding, discardUnavailableEmailLink, emailBindingId, isEmailSubject, readEmailBinding, replaceEmailBinding, type StoredEmailBinding } from './emailBinding.js'
import { guestIdentityId, readGuestIdentity, replaceGuestIdentity } from './identityStore.js'

const RETRIES = 6
const conflict = () => new HttpError(HTTP_STATUS.conflict, 'Email identity changed. Restart sign-in.')
function requireSubject(subject: string): void {
  if (!isEmailSubject(subject)) throw new HttpError(HTTP_STATUS.unauthorized, 'Invalid email identity.')
}
function requireGuest(userId: string): void {
  if (!/^guest_[a-f0-9]{32}$/.test(userId)) throw new HttpError(HTTP_STATUS.unauthorized, 'Invalid guest identity.')
}
async function markBound(config: ApiConfig, binding: StoredEmailBinding): Promise<boolean> {
  const { _etag, ...row } = binding
  return replaceEmailBinding(config, binding, { ...row, state: 'bound' })
}
async function finishCreation(config: ApiConfig, binding: StoredEmailBinding): Promise<string | undefined> {
  const current = await readGuestIdentity(config, binding.playerId)
  if (!current) {
    const identity = { id: guestIdentityId, userId: binding.playerId, kind: 'registered' as const,
      state: 'active' as const, lastActiveAt: Date.now(), linkSubject: binding.userId, linkProvider: 'email' as const }
    try { await cosmosContainer(config, 'players').items.create(identity) }
    catch (error) { if (!isConflictError(error)) throw error }
    return undefined
  }
  if (current.kind !== 'registered' || current.state !== 'active' ||
      current.linkProvider !== 'email' || current.linkSubject !== binding.userId) throw conflict()
  return await markBound(config, binding) ? binding.playerId : undefined
}
/** A pending binding is created only after both the guest session and email
 * proof have been verified. The verified email can resume an interrupted link. */
async function finishLink(config: ApiConfig, binding: StoredEmailBinding): Promise<string | undefined> {
  const guest = await readGuestIdentity(config, binding.playerId)
  if (!guest) throw conflict()
  if (guest.state === 'purging' || guest.state === 'archived' ||
      (guest.kind === 'registered' && (guest.linkProvider !== 'email' || guest.linkSubject !== binding.userId))) {
    await discardUnavailableEmailLink(config, binding)
    return undefined
  }
  if (guest.kind === 'registered') {
    if (guest.state !== 'active') throw conflict()
    return await markBound(config, binding) ? binding.playerId : undefined
  }
  if (guest.state === 'active') {
    const { _etag, ...row } = guest
    await replaceGuestIdentity(config, { ...row, state: 'linking', linkSubject: binding.userId, linkProvider: 'email' }, _etag)
    return undefined
  }
  if (guest.state !== 'linking' || guest.linkProvider !== 'email' || guest.linkSubject !== binding.userId) throw conflict()
  const { _etag, ...row } = guest
  await replaceGuestIdentity(config, { ...row, kind: 'registered', state: 'active' }, _etag)
  return undefined
}
async function resolveBinding(config: ApiConfig, binding: StoredEmailBinding): Promise<string | undefined> {
  if (binding.state === 'creating') return finishCreation(config, binding)
  if (binding.state === 'pending' || binding.state === 'committing') return finishLink(config, binding)
  if (binding.state !== 'bound') throw conflict()
  const guest = await readGuestIdentity(config, binding.playerId)
  if (guest?.kind !== 'registered' || guest.state !== 'active' ||
      guest.linkProvider !== 'email' || guest.linkSubject !== binding.userId) throw conflict()
  return binding.playerId
}
/** Call only after a consumed email OTP. */
export async function resolveEmailPlayerId(config: ApiConfig, subject: string,
  beforeCreate: AccountCreationAdmission): Promise<string> {
  requireSubject(subject)
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const binding = await readEmailBinding(config, subject)
    if (binding) {
      const owner = await resolveBinding(config, binding)
      if (owner) return owner
      continue
    }
    await beforeCreate(subject)
    await createEmailBinding(config, { id: emailBindingId, userId: subject,
      playerId: `guest_${randomBytes(16).toString('hex')}`, state: 'creating' })
  }
  throw conflict()
}
export async function existingEmailOwner(config: ApiConfig, subject: string, guestId: string): Promise<string | undefined> {
  requireSubject(subject)
  requireGuest(guestId)
  const binding = await readEmailBinding(config, subject)
  if (!binding) return undefined
  if (binding.playerId === guestId && (binding.state === 'pending' || binding.state === 'committing' || binding.state === 'bound'))
    return undefined
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const current = attempt === 0 ? binding : await readEmailBinding(config, subject)
    if (!current) return undefined
    const owner = await resolveBinding(config, current)
    if (owner) return owner
  }
  throw conflict()
}
/** Caller independently verifies the guest session and consumed email challenge. */
export async function linkGuestEmailIdentity(config: ApiConfig, guestId: string, subject: string) {
  requireSubject(subject)
  requireGuest(guestId)
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const binding = await readEmailBinding(config, subject)
    if (!binding) {
      const guest = await readGuestIdentity(config, guestId)
      if (guest?.kind !== 'guest' || guest.state !== 'active') throw conflict()
      await createEmailBinding(config, { id: emailBindingId, userId: subject, playerId: guestId, state: 'pending' })
      continue
    }
    if (binding.playerId !== guestId) throw conflict()
    const owner = await resolveBinding(config, binding)
    if (owner) return { userId: owner, kind: 'registered' as const }
  }
  throw conflict()
}
