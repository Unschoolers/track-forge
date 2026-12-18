import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest } from '@azure/functions'
import { verifyGoogleUser } from '../auth/auth.js'
import { HttpError } from '../http/http.js'
import { getConfig } from '../infrastructure/config.js'
import { adminSessionStore, authorizeAdminSession, type AdminOwner } from './adminSessions.js'

export const ADMIN_ORIGIN = 'https://unschoolers.github.io'

export function configuredAdminOwner(): AdminOwner {
  const audience = process.env.TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID?.trim()
  const subject = process.env.TRACKFORGE_ADMIN_GOOGLE_SUB?.trim()
  if (!audience || !subject || !/^[0-9]{1,128}$/.test(subject)) throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Moderation dashboard is not configured.')
  return { subject, audience }
}

/** Only a fresh Google credential for the dedicated admin audience can enroll a browser. */
export async function authorizeGoogleOwner(request: HttpRequest, owner = configuredAdminOwner()): Promise<void> {
  if (await verifyGoogleUser(request, owner.audience) !== owner.subject) throw new HttpError(HTTP_STATUS.forbidden, 'Administrator access required.')
}

export async function authorizeModerator(request: HttpRequest): Promise<void> {
  const owner = configuredAdminOwner()
  const token = /^Bearer ([^\s]+)$/i.exec(request.headers?.get('authorization') ?? '')?.[1]
  if (token?.startsWith('tfa1.')) {
    await authorizeAdminSession(adminSessionStore(getConfig()), owner, token)
    return
  }
  // Existing dashboard clients can still use verified Google credentials during rollout.
  await authorizeGoogleOwner(request, owner)
}

/** Only call with an already authenticated Google subject or its verified device session. */
export function isCupPracticeOwner(subject: string): boolean {
  const owner = process.env.TRACKFORGE_ADMIN_GOOGLE_SUB?.trim()
  return Boolean(process.env.TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID?.trim() &&
    owner && /^[0-9]{1,128}$/.test(owner) && subject === owner)
}
