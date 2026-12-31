import { resumePracticeCertification, startPracticeCertification, submitPracticeCertification } from '../../cups/cupPracticeProof.js'
import { HttpError } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { isDigest } from '../../tracks/trackBackup.js'
import { configuredAdminOwner } from '../adminIdentity.js'
import { readCupDraft } from './adminCupDrafts.js'

function practiceRound(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid practice round.')
  return value
}

export function isLineCertificationAction(action: unknown): boolean {
  return action === 'line-start' || action === 'line-submit' || action === 'line-resume'
}

/** Called only after existing admin-owner authorization. Reuse the game's
 * private proof session, not a new authority or client-reported certificate. */
export async function adminCupLineCertification(config: ApiConfig, body: Record<string, unknown>, now: number) {
  if (!isDigest(body.id)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid practice draft.')
  const userId = configuredAdminOwner().subject
  switch (body.action) {
    case 'line-start': {
      const draft = await readCupDraft(config, body.id)
      const roundIndex = practiceRound(body.round)
      if (roundIndex >= draft.tracks.length)
        throw new HttpError(HTTP_STATUS.badRequest, 'Invalid practice round.')
      return startPracticeCertification(config, draft, userId, now, { roundIndex, source: 'studio' })
    }
    case 'line-submit':
      if (typeof body.sessionId !== 'string') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid practice session.')
      return submitPracticeCertification(config, { userId, draftId: body.id, sessionId: body.sessionId }, body.raw, now, 'studio')
    case 'line-resume':
      return resumePracticeCertification(config, userId, body.id, practiceRound(body.round))
    default:
      throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup line certification action.')
  }
}
