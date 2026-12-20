import { FORGE_PASS } from '../../../../src/domain/progression/winterEdition.js'
import type { gamePrincipal } from '../auth/auth.js'
import { readGuestIdentity, resolveGooglePlayerId } from '../auth/identityStore.js'
import { isCupPracticeOwner } from '../admin/adminIdentity.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { ApiConfig } from '../infrastructure/config.js'

type Principal = Awaited<ReturnType<typeof gamePrincipal>>

/** The principal must come from gamePrincipal, including for device sessions.
 * A linked account's player ID is not its Google subject. Recheck the binding
 * before granting owner privileges so replacements cannot retain access. */
export async function isRehearsalOwner(config: ApiConfig, principal: Principal): Promise<boolean> {
  if (principal.kind !== 'registered') return false
  const { userId } = principal
  let subject: string | undefined
  // Legacy numeric principals have already passed gamePrincipal's legacy
  // binding admission. resolveGooglePlayerId only handles linked bindings.
  if (/^[0-9]{1,128}$/.test(userId)) return isCupPracticeOwner(userId)
  if (/^guest_[a-f0-9]{32}$/.test(userId)) {
    const identity = await readGuestIdentity(config, userId)
    if (identity?.state !== 'active' || identity.kind !== 'registered') return false
    subject = identity.linkSubject
  }
  if (!subject || !isCupPracticeOwner(subject)) return false
  return await resolveGooglePlayerId(config, subject) === userId
}

export async function requireRehearsalOwner(config: ApiConfig, principal: Principal): Promise<void> {
  if (!await isRehearsalOwner(config, principal))
    throw new HttpError(HTTP_STATUS.forbidden, 'Season rehearsal owner access required.')
}

/** Owner premium is a server policy across seasons, independent of purchase.
 * Availability is bounded by the official launch; the run guard must also
 * enforce this deadline on every write. */
export async function ownerSeasonAccess(config: ApiConfig, principal: Principal, now: number):
  Promise<{ ownerPremium?: true; rehearsalAvailable?: true }> {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid season access time.')
  if (!await isRehearsalOwner(config, principal)) return {}
  return { ownerPremium: true, ...(now < FORGE_PASS.startsAt ? { rehearsalAvailable: true as const } : {}) }
}
