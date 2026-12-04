import type { HttpRequest } from '@azure/functions'
import { verifyGoogleUser } from './auth.js'
import { HttpError } from './http.js'

export const ADMIN_ORIGIN = 'https://unschoolers.github.io'

/** Dedicated Google OAuth web audience and immutable subject; never authorize by email or Origin alone. */
export async function authorizeModerator(request: HttpRequest): Promise<void> {
  const clientId = process.env.TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID?.trim()
  const owner = process.env.TRACKFORGE_ADMIN_GOOGLE_SUB?.trim()
  if (!clientId || !/^[0-9]{1,128}$/.test(owner ?? '')) throw new HttpError(503, 'Moderation dashboard is not configured.')
  if (await verifyGoogleUser(request, clientId) !== owner) throw new HttpError(403, 'Administrator access required.')
}

/** Only call with an already authenticated Google subject or its verified device session. */
export function isFeatureLabOwner(subject: string): boolean {
  const owner = process.env.TRACKFORGE_ADMIN_GOOGLE_SUB?.trim()
  return Boolean(process.env.TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID?.trim() &&
    owner && /^[0-9]{1,128}$/.test(owner) && subject === owner)
}
