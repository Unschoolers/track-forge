import type { ApiConfig } from '../infrastructure/config.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { AccountCreationAdmission } from './accountCreationPolicy.js'
import { existingGoogleOwner, linkGuestGoogleIdentity, replaceGoogleOwner, reserveLegacyGoogleOwner } from './guestLink.js'

/** Provider subjects identify credentials, not player owners or device sessions. */
export type VerifiedProviderIdentity = { readonly provider: 'google'; readonly subject: string }

function googleSubject(identity: VerifiedProviderIdentity): string {
  if (identity.provider !== 'google' || !/^[0-9]{1,128}$/.test(identity.subject))
    throw new HttpError(HTTP_STATUS.unauthorized, 'Invalid account identity.')
  return identity.subject
}

// Existing-only callers must never create an account if its binding changed.
const rejectUnexpectedCreation: AccountCreationAdmission = async () => {
  throw new HttpError(HTTP_STATUS.conflict, 'Account changed. Restart sign-in.')
}

export function resolveRegisteredIdentity(config: ApiConfig, identity: VerifiedProviderIdentity,
  beforeCreate: AccountCreationAdmission = rejectUnexpectedCreation): Promise<string> {
  return reserveLegacyGoogleOwner(config, googleSubject(identity), beforeCreate)
}

export function linkRegisteredIdentity(config: ApiConfig, userId: string, identity: VerifiedProviderIdentity, assertUnclaimed: (owner: string) => Promise<void>) {
  return linkGuestGoogleIdentity(config, userId, googleSubject(identity), assertUnclaimed)
}

export function existingRegisteredOwner(config: ApiConfig, identity: VerifiedProviderIdentity, guestId: string): Promise<string | undefined> {
  return existingGoogleOwner(config, googleSubject(identity), guestId)
}

export function replaceRegisteredOwner(config: ApiConfig, identity: VerifiedProviderIdentity, guestId: string, existingId: string): Promise<string> {
  return replaceGoogleOwner(config, googleSubject(identity), guestId, existingId)
}
