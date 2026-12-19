import type { HttpRequest, InvocationContext } from '@azure/functions'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError, allowedOrigin, readBody, response } from '../http/http.js'
import { admitGoogleCupParticipation } from '../auth/guestLink.js'
import { registeredGameUser } from '../auth/auth.js'
import { creatorSafetyKey, cosmosPublicContentSafety } from '../moderation/publicContentSafety.js'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { MAX_REPLAY_BYTES } from '../verification/replayContract.js'
import { isDigest } from '../tracks/trackBackup.js'
import { readCupManifest } from './weeklyCupManifestStore.js'
import { activeCupWeek, withEffectiveCupWindow } from './cupEffectiveSchedule.js'
import { issueOfficialCupRound, resumeOfficialCupRound, restartOfficialCup, submitOfficialCupRound } from './cupOrderedAttemptService.js'
import { abandonOfficialCupAttempt } from './cupOrderedAttemptRetirement.js'
import { usesCupPartition } from './cupStorageLocation.js'
import { issuePartitionedCupRound, restartPartitionedCup } from './cupPartitionAdmission.js'
import { abandonPartitionedCup } from './cupPartitionOutcome.js'
import { resumePartitionedCupRound, submitPartitionedCupRound } from './cupPartitionAttemptService.js'
import { publicProofStatus, readOfficialAttemptView } from './cupOfficialAttemptView.js'
import type { OrderedAttemptRef } from './cupOrderedAttempt.js'

const PROTOCOL = 1
const MAX_BODY_CHARS = MAX_REPLAY_BYTES + 16_384
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)
type Command = { readonly week: number; readonly revision: string } & (
  { readonly action: 'read' | 'issue' | 'resume' } |
  { readonly action: 'restart' | 'abandon'; readonly attemptId: string } |
  { readonly action: 'restart-round'; readonly sessionId: string } |
  { readonly action: 'submit'; readonly sessionId: string; readonly raw: string }
)

function badCommand(): never {
  throw new HttpError(HTTP_STATUS.badRequest, 'Invalid verified Cup command.')
}
function decodeCommand(body: Record<string, unknown>): Command {
  if (body.protocol !== PROTOCOL) throw new HttpError(HTTP_STATUS.upgradeRequired, 'Update Track Forge for verified Cup racing.')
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

async function requireVerifiedSelection(config: ApiConfig, command: Command) {
  const manifest = await readCupManifest(config, command.week, usesCupPartition(command.week) ? undefined : 'current')
  if (!manifest || !isVerifiedCup(manifest.snapshot) || manifest.revision !== command.revision)
    throw new HttpError(HTTP_STATUS.conflict, 'Verified Cup revision unavailable. Refresh the Cup.')
  const selection = await withEffectiveCupWindow(config, { schemaVersion: 1, source: 'published',
    snapshot: manifest.snapshot, revision: manifest.revision })
  return selection.effectiveWindow ?? selection.snapshot
}

function attemptCommands(week: number) {
  return usesCupPartition(week) ? {
    issue: issuePartitionedCupRound, resume: resumePartitionedCupRound, restart: restartPartitionedCup,
    abandon: abandonPartitionedCup, submit: submitPartitionedCupRound,
  } : {
    issue: issueOfficialCupRound, resume: resumeOfficialCupRound, restart: restartOfficialCup,
    abandon: abandonOfficialCupAttempt, submit: submitOfficialCupRound,
  }
}

async function mutateAttempt(config: ApiConfig, ref: OrderedAttemptRef, command: Command) {
  const commands = attemptCommands(ref.week)
  switch (command.action) {
    case 'read': return
    case 'issue': await commands.issue(config, ref); return
    case 'restart-round': await commands.issue(config, ref, Date.now, command.sessionId); return
    case 'resume': await commands.resume(config, ref); return
    case 'restart': await commands.restart(config, ref, command.attemptId); return
    case 'abandon': await commands.abandon(config, ref, command.attemptId); return
    case 'submit': return publicProofStatus(await commands.submit(config, {
      ...ref, sessionId: command.sessionId, raw: command.raw,
    }))
  }
}

async function applyCupParticipation(config: ApiConfig, ref: OrderedAttemptRef, command: Command, window: { startsAt: number; endsAt: number }) {
  const now = Date.now()
  if (now < window.startsAt || now >= window.endsAt || command.action === 'read' ||
      command.action === 'resume' || command.action === 'abandon') return
  if (command.action === 'issue' && await activeCupWeek(config, now) !== ref.week) return
  await admitGoogleCupParticipation(config, ref.userId, ref.week, command.action === 'issue')
}

async function officialAttemptAction(config: ApiConfig, userId: string, command: Command) {
  const window = await requireVerifiedSelection(config, command)
  const ref = { userId, week: command.week }
  // Restrict new competition, but do not block reading, abandonment or
  // recovery of already accepted work if the account is later suspended.
  if (command.action === 'issue' || command.action === 'restart' || command.action === 'restart-round') {
    if (await cosmosPublicContentSafety(config).suspended(creatorSafetyKey(userId)))
      throw new HttpError(HTTP_STATUS.forbidden, 'Public publishing is suspended.')
  }
  await applyCupParticipation(config, ref, command, window)
  const submission = await mutateAttempt(config, ref, command)
  const attempt = await readOfficialAttemptView(config, ref, Date.now(), window.endsAt)
  return { protocol: PROTOCOL, attempt, ...(submission ? { submission } : {}) }
}

export async function cupOfficialAttemptHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    if (process.env.TRACKFORGE_ENABLED !== 'true')
      throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const config = getConfig()
    const userId = await registeredGameUser(request, config.googleClientId)
    const command = decodeCommand(await readBody(request, MAX_BODY_CHARS))
    const result = await officialAttemptAction(config, userId, command)
    const pending = result.submission?.status === 'pending' ||
      result.attempt?.status === 'pending' || result.attempt?.status === 'finalizing'
    return response(pending ? HTTP_STATUS.accepted : HTTP_STATUS.ok, result, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Verified Cup attempt unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Verified Cup attempt unavailable. Retry the same session.' }, origin)
  }
}

registerHttp('trackForgeCupOfficialAttempt', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/weekly-cup/attempt', handler: cupOfficialAttemptHandler })

