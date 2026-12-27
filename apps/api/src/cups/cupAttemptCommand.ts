import { GAME_NAME } from '../../../../src/domain/gameBrand.js'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { TUNED_CUP_TUNING_REVISION } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/httpError.js'
import { decodeCupPlayerTuning, MAX_REPLAY_BYTES, type PlayerTuning } from '../verification/replayContract.js'
import { isDigest } from '../tracks/trackBackup.js'

export const CUP_ATTEMPT_PROTOCOL = 1
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)
type CupAttemptIdentity = { readonly week: number; readonly revision: string }
export type CupAttemptCommand = CupAttemptIdentity & (
  { readonly action: 'read' | 'resume' } |
  { readonly action: 'issue'; readonly playerTuning?: PlayerTuning } |
  { readonly action: 'restart'; readonly attemptId: string; readonly playerTuning?: PlayerTuning } |
  { readonly action: 'abandon'; readonly attemptId: string } |
  { readonly action: 'restart-round'; readonly sessionId: string } |
  { readonly action: 'submit'; readonly sessionId: string; readonly raw: string }
)

function badCommand(): never {
  throw new HttpError(HTTP_STATUS.badRequest, 'Invalid verified Cup command.')
}

function requestedTuning(body: Record<string, unknown>, baseSize: number): { playerTuning?: PlayerTuning } {
  const size = Object.keys(body).length
  if (size === baseSize && !Object.hasOwn(body, 'playerTuning')) return {}
  const playerTuning = decodeCupPlayerTuning(body.playerTuning)
  if (size !== baseSize + 1 || playerTuning?.revision !== TUNED_CUP_TUNING_REVISION) return badCommand()
  return { playerTuning }
}
export function decodeCupAttemptCommand(body: Record<string, unknown>): CupAttemptCommand {
  if (body.protocol !== CUP_ATTEMPT_PROTOCOL) throw new HttpError(HTTP_STATUS.upgradeRequired, `Update ${GAME_NAME} for verified Cup racing.`)
  if (!isWeeklyCupId(body.week) || !isDigest(body.revision)) return badCommand()
  return decodeAttemptAction({ week: body.week, revision: body.revision }, body)
}

function decodeAttemptAction(base: CupAttemptIdentity, body: Record<string, unknown>): CupAttemptCommand {
  const size = Object.keys(body).length
  switch (body.action) {
    case 'read': case 'resume':
      return size === 4 ? { ...base, action: body.action } : badCommand()
    case 'issue': return { ...base, action: body.action, ...requestedTuning(body, 4) }
    case 'restart':
      return uuid(body.attemptId) ? { ...base, action: body.action, attemptId: body.attemptId, ...requestedTuning(body, 5) } : badCommand()
    case 'abandon':
      return size === 5 && uuid(body.attemptId) ? { ...base, action: body.action, attemptId: body.attemptId } : badCommand()
    default: return decodeRoundAction(base, body, size)
  }
}

function decodeRoundAction(base: CupAttemptIdentity, body: Record<string, unknown>, size: number): CupAttemptCommand {
  switch (body.action) {
    case 'restart-round':
      return size === 5 && uuid(body.sessionId) ? { ...base, action: body.action, sessionId: body.sessionId } : badCommand()
    case 'submit':
      return size === 6 && uuid(body.sessionId) && typeof body.raw === 'string' &&
        Buffer.byteLength(body.raw, 'utf8') <= MAX_REPLAY_BYTES
        ? { ...base, action: body.action, sessionId: body.sessionId, raw: body.raw } : badCommand()
    default: return badCommand()
  }
}

