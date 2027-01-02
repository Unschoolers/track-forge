import { resolveGiftRecipient } from './adminGiftRecipient.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { readProgress } from '../progression/repository.js'
import { digest } from '../tracks/trackBackup.js'

export function supportBinding(id: string): string {
  return digest(JSON.stringify(['admin-player-support-v1', id]))
}

export function isSupportBinding(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

export async function requireSupportRecipient(config: ApiConfig, mode: unknown, value: unknown, binding: unknown) {
  if (!isSupportBinding(binding)) throw new HttpError(HTTP_STATUS.badRequest, 'Look up the player again before inspecting support history.')
  const id = await resolveGiftRecipient(config, mode, value)
  if (!id || supportBinding(id) !== binding)
    throw new HttpError(HTTP_STATUS.conflict, 'Player lookup changed. Look up the player again.')
  await requireAccountNotDeleting(config, id)
  const progress = await readProgress(config, id)
  if (!progress) throw new HttpError(HTTP_STATUS.notFound, 'Player not found.')
  if (progress.accountDeletionRequestedAt !== undefined) throw new HttpError(HTTP_STATUS.gone, 'This account is being deleted.')
  return { id, progress }
}
