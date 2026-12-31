import type { HttpRequest, InvocationContext } from '@azure/functions'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logHttpHandlerFailure } from '../infrastructure/httpFailureTelemetry.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError, allowedOrigin, readBody, response } from '../http/http.js'
import { admitGoogleCupParticipation } from '../auth/guestLink.js'
import { registeredGameUser } from '../auth/auth.js'
import { creatorSafetyKey, cosmosPublicContentSafety } from '../moderation/publicContentSafety.js'
import { CUP_LINEUP_CLIENT_CONTRACT, CUP_MIXED_CLIENT_CONTRACT, cupAllowsTuning, isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { cupAttemptResponse } from './cupAttemptLimits.js'
import { MAX_REPLAY_BYTES } from '../verification/replayContract.js'
import { readCupManifest } from './weeklyCupManifestStore.js'
import { activeCupWeek, withEffectiveCupWindow } from './cupEffectiveSchedule.js'
import { issueOfficialCupRound, resumeOfficialCupRound, restartOfficialCup, submitOfficialCupRound } from './cupOrderedAttemptService.js'
import { abandonOfficialCupAttempt } from './cupOrderedAttemptRetirement.js'
import { usesCupPartition } from './cupStorageLocation.js'
import { issuePartitionedCupRound, restartPartitionedCup } from './cupPartitionAdmission.js'
import { abandonPartitionedCup } from './cupPartitionOutcome.js'
import { resumePartitionedCupRound, submitPartitionedCupRound } from './cupPartitionAttemptService.js'
import { publicProofStatus, readOfficialAttemptView } from './cupOfficialAttemptView.js'
import { CUP_ATTEMPT_PROTOCOL, decodeCupAttemptCommand, type CupAttemptCommand } from './cupAttemptCommand.js'
import type { OrderedAttemptRef } from './cupOrderedAttempt.js'

const MAX_BODY_CHARS = MAX_REPLAY_BYTES + 16_384

function requireMixedClient(week: number, mixedContract: string | null, lineup: boolean): void {
  if (!usesCupPartition(week)) throw new HttpError(HTTP_STATUS.conflict, 'Mixed Cup partition unavailable.')
  if (mixedContract === String(CUP_LINEUP_CLIENT_CONTRACT)) return
  if (lineup || mixedContract !== String(CUP_MIXED_CLIENT_CONTRACT))
    throw new HttpError(HTTP_STATUS.upgradeRequired, 'Update the game to enter this Cup.')
}

async function requireVerifiedSelection(config: ApiConfig, command: CupAttemptCommand, mixedContract: string | null) {
  const manifest = await readCupManifest(config, command.week, usesCupPartition(command.week) ? undefined : 'current')
  if (!manifest || !isVerifiedCup(manifest.snapshot) || manifest.revision !== command.revision)
    throw new HttpError(HTTP_STATUS.conflict, 'Verified Cup revision unavailable. Refresh the Cup.')
  const { calibration } = manifest.snapshot
  const mixed = calibration !== undefined
  if (mixed) requireMixedClient(command.week, mixedContract, 'rounds' in calibration)
  if ('playerTuning' in command && command.playerTuning && !cupAllowsTuning(manifest.snapshot))
    throw new HttpError(HTTP_STATUS.badRequest, 'This Cup uses stock performance.')
  const selection = await withEffectiveCupWindow(config, { schemaVersion: 1, source: 'published',
    snapshot: manifest.snapshot, revision: manifest.revision })
  return { mixed, window: selection.effectiveWindow ?? selection.snapshot }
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

async function mutateAttempt(config: ApiConfig, ref: OrderedAttemptRef, command: CupAttemptCommand, mixed: boolean) {
  const commands = attemptCommands(ref.week)
  switch (command.action) {
    case 'read': return
    case 'issue':
      if (command.playerTuning) await commands.issue(config, ref, Date.now, undefined, command.playerTuning)
      else await commands.issue(config, ref)
      return
    case 'restart-round': await commands.issue(config, ref, Date.now, command.sessionId); return
    case 'resume': await commands.resume(config, ref); return
    case 'restart':
      if (command.playerTuning) await commands.restart(config, ref, command.attemptId, Date.now, command.playerTuning)
      else await commands.restart(config, ref, command.attemptId)
      return
    case 'abandon': await commands.abandon(config, ref, command.attemptId); return
    case 'submit': return publicProofStatus(await commands.submit(config, {
      ...ref, sessionId: command.sessionId, raw: command.raw,
    }), mixed)
  }
}

async function applyCupParticipation(config: ApiConfig, ref: OrderedAttemptRef, command: CupAttemptCommand, window: { startsAt: number; endsAt: number }) {
  const now = Date.now()
  if (now < window.startsAt || now >= window.endsAt || command.action === 'read' ||
      command.action === 'resume' || command.action === 'abandon') return
  if (command.action === 'issue' && await activeCupWeek(config, now) !== ref.week) return
  await admitGoogleCupParticipation(config, ref.userId, ref.week, command.action === 'issue')
}

async function officialAttemptAction(config: ApiConfig, userId: string, command: CupAttemptCommand, mixedContract: string | null) {
  const { mixed, window } = await requireVerifiedSelection(config, command, mixedContract)
  const ref = { userId, week: command.week }
  // Restrict new competition, but do not block reading, abandonment or
  // recovery of already accepted work if the account is later suspended.
  if (command.action === 'issue' || command.action === 'restart' || command.action === 'restart-round') {
    if (await cosmosPublicContentSafety(config).suspended(creatorSafetyKey(userId)))
      throw new HttpError(HTTP_STATUS.forbidden, 'Public publishing is suspended.')
  }
  await applyCupParticipation(config, ref, command, window)
  const submission = await mutateAttempt(config, ref, command, mixed)
  const attempt = await readOfficialAttemptView(config, ref, Date.now(), window.endsAt)
  return { protocol: CUP_ATTEMPT_PROTOCOL, attempt, ...(submission ? { submission } : {}) }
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
    const command = decodeCupAttemptCommand(await readBody(request, MAX_BODY_CHARS))
    const result = await officialAttemptAction(config, userId, command, request.query.get('mixedContract'))
    const pending = result.submission?.status === 'pending' ||
      result.attempt?.status === 'pending' || result.attempt?.status === 'finalizing'
    return response(pending ? HTTP_STATUS.accepted : HTTP_STATUS.ok, cupAttemptResponse(result, request.query), origin)
  } catch (error) {
    logHttpHandlerFailure(context, 'Verified Cup attempt unavailable', error)
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Verified Cup attempt unavailable. Retry the same session.' }, origin)
  }
}

registerHttp('trackForgeCupOfficialAttempt', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/weekly-cup/attempt', handler: cupOfficialAttemptHandler })

