import type { ApiConfig } from '../infrastructure/config.js'
import { resolveAccountKind } from '../auth/identityStore.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

export async function requireRegisteredReward(config: ApiConfig, userId: string): Promise<void> {
  if (await resolveAccountKind(config, userId) !== 'registered')
    throw new HttpError(HTTP_STATUS.forbidden, 'Secure your account to receive this reward.')
}
