import { GAME_NAME } from '../../../../src/domain/gameBrand.js'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/httpError.js'
import { MAX_REPLAY_BYTES } from '../verification/replayContract.js'
import { isDigest } from '../tracks/trackBackup.js'

export const CUP_ATTEMPT_PROTOCOL = 1
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)
export type CupAttemptCommand = { readonly week: number; readonly revision: string } & (
  { readonly action: 'read' | 'issue' | 'resume' } |
  { readonly action: 'restart' | 'abandon'; readonly attemptId: string } |
  { readonly action: 'restart-round'; readonly sessionId: string } |
  { readonly action: 'submit'; readonly sessionId: string; readonly raw: string }
)

function badCommand(): never {
  throw new HttpError(HTTP_STATUS.badRequest, 'Invalid verified Cup command.')
}
export function decodeCupAttemptCommand(body: Record<string, unknown>): CupAttemptCommand {
  if (body.protocol !== CUP_ATTEMPT_PROTOCOL) throw new HttpError(HTTP_STATUS.upgradeRequired, `Update ${GAME_NAME} for verified Cup racing.`)
  if (!isWeeklyCupId(body.week) || !isDigest(body.revision)) return badCommand()
  const base = { week: body.week, revision: body.revision }
  const size = Object.keys(body).length
  switch (body.action) {
    case 'read': case 'issue': case 'resume':
      return size === 4 ? { ...base, action: body.action } : badCommand()
    case 'restart': case 'abandon':
      return size === 5 && uuid(body.attemptId) ? { ...base, action: body.action, attemptId: body.attemptId } : badCommand()
    case 'restart-round':
      return size === 5 && uuid(body.sessionId) ? { ...base, action: body.action, sessionId: body.sessionId } : badCommand()
    case 'submit':
      return size === 6 && uuid(body.sessionId) && typeof body.raw === 'string' &&
        Buffer.byteLength(body.raw, 'utf8') <= MAX_REPLAY_BYTES
        ? { ...base, action: body.action, sessionId: body.sessionId, raw: body.raw } : badCommand()
    default: return badCommand()
  }
}

