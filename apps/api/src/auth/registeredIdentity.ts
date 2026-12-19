import type { ApiConfig } from '../infrastructure/config.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { AccountCreationAdmission } from './accountCreationPolicy.js'
import { linkGuestGoogleIdentity, reserveLegacyGoogleOwner } from './guestLink.js'

/** Provider subjects identify credentials, not player owners or device sessions. */
export type VerifiedProviderIdentity = { readonly provider: 'google'; readonly subject: string }

function googleSubject(identity: VerifiedProviderIdentity): string {
  if (identity.provider !== 'google' || !/^[0-9]{1,128}$/.test(identity.subject))
    throw new HttpError(HTTP_STATUS.unauthorized, 'Invalid account identity.')
  return identity.subject
}

export function resolveRegisteredIdentity(config: ApiConfig, identity: VerifiedProviderIdentity, beforeCreate: AccountCreationAdmission): Promise<string> {
  return reserveLegacyGoogleOwner(config, googleSubject(identity), beforeCreate)
}

export function linkRegisteredIdentity(config: ApiConfig, userId: string, identity: VerifiedProviderIdentity, assertUnclaimed: (owner: string) => Promise<void>) {
  return linkGuestGoogleIdentity(config, userId, googleSubject(identity), assertUnclaimed)
}
