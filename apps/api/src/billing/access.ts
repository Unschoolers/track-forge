import type { ApiConfig } from '../infrastructure/config.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { isRehearsalOwner } from '../progression/rehearsalOwner.js'
import { billingMode } from './environment.js'

export async function billingPlayerAllowed(config: ApiConfig, userId: string): Promise<boolean> {
  const mode = billingMode(config)
  if (!mode) return false
  return mode !== 'owner-test' || await isRehearsalOwner(config, { userId, kind: 'registered' })
}

export async function requireBillingPlayer(config: ApiConfig, userId: string): Promise<void> {
  if (!await billingPlayerAllowed(config, userId))
    throw new HttpError(HTTP_STATUS.forbidden, 'Purchases are available to the owner only.')
}
