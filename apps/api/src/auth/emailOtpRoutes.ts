import { GAME_NAME } from '../../../../src/domain/gameBrand.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { accountCreationAdmission, accountCreationScope } from './accountCreationPolicy.js'
import { accountCreationRateStore } from './accountCreationStore.js'
import { requireCurrentClient } from './clientVersion.js'
import { issueSession, revokeSession, sessionPrincipal, sessionStore } from './deviceSessions.js'
import { linkGuestEmailIdentity, resolveEmailPlayerId } from './emailIdentity.js'
import { EmailOtpError, EmailOtpService } from './emailOtp.js'
import { cosmosEmailOtpStore } from './emailOtpStore.js'
import { MailtrapEmailSender, readMailtrapEmailConfig } from './emailSender.js'

const MAX_BODY_CHARS = 1024

function otpService(config: ApiConfig): EmailOtpService {
  return new EmailOtpService({
    store: cosmosEmailOtpStore(config),
    limits: accountCreationRateStore(config),
    secret: process.env.TRACKFORGE_EMAIL_OTP_KEY ?? '',
    deliver: async (email, code) => {
      const sender = new MailtrapEmailSender(readMailtrapEmailConfig())
      await sender.send({ to: email, subject: `Your ${GAME_NAME} sign-in code`,
        text: `Your ${GAME_NAME} sign-in code is ${code}. It expires in 10 minutes. Do not share this code. If you did not request it, ignore this email.` })
    },
  })
}

function deletionOrigin(request: HttpRequest): string | undefined {
  const configured = process.env.TRACKFORGE_ACCOUNT_DELETION_WEB_ORIGIN
  if (!configured || request.headers.get('origin') !== configured) return undefined
  const url = new URL(configured)
  if (url.protocol !== 'https:' || configured !== url.origin) throw new Error('Invalid deletion origin.')
  return configured
}

function enforceAvailable(request: HttpRequest, deletion: boolean): void {
  if (process.env.TRACKFORGE_ENABLED !== 'true' || process.env.TRACKFORGE_SESSIONS_ENABLED !== 'true')
    throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Email sign-in temporarily unavailable.')
  if (deletion) {
    if (process.env.TRACKFORGE_ACCOUNT_DELETION_ENABLED !== 'true')
      throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Account deletion temporarily unavailable.')
  } else requireCurrentClient(request)
}

interface VerifyRequest {
  challengeId: string
  code: string
  expectedUserId?: string
  existingOnly: boolean
}

function parseVerify(body: Record<string, unknown>): VerifyRequest {
  if (Object.keys(body).some(key => !['challengeId', 'code', 'expectedUserId', 'existingOnly'].includes(key)) ||
      typeof body.challengeId !== 'string' || typeof body.code !== 'string' ||
      (body.expectedUserId !== undefined && !isPlayerId(body.expectedUserId)) ||
      (body.existingOnly !== undefined && typeof body.existingOnly !== 'boolean'))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid email code request.')
  return { challengeId: body.challengeId, code: body.code,
    ...(body.expectedUserId === undefined ? {} : { expectedUserId: body.expectedUserId }), existingOnly: body.existingOnly === true }
}

async function rejectCreation(): Promise<never> {
  throw new HttpError(HTTP_STATUS.unauthorized, 'No matching email account. Check your sign-in details.')
}

async function resolveOwner(config: ApiConfig, request: HttpRequest, body: VerifyRequest, subject: string, deletion: boolean) {
  const bearerHeader = request.headers.get('authorization')
  if (bearerHeader !== null) {
    if (deletion || body.existingOnly) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid account link request.')
    const bearer = /^Bearer ([^\s]+)$/i.exec(bearerHeader)?.[1]
    if (!bearer) throw new HttpError(HTTP_STATUS.unauthorized, 'Guest session required.')
    const store = sessionStore(config)
    const principal = await sessionPrincipal(store, bearer)
    if (principal.kind !== 'guest' || (body.expectedUserId !== undefined && principal.userId !== body.expectedUserId))
      throw new HttpError(HTTP_STATUS.forbidden, 'Guest account changed.')
    await requireAccountNotDeleting(config, principal.userId)
    await sessionPrincipal(store, bearer)
    const linked = await linkGuestEmailIdentity(config, principal.userId, subject)
    return { userId: linked.userId, bearer }
  }
  const existing = deletion || body.existingOnly || body.expectedUserId !== undefined
  const userId = await resolveEmailPlayerId(config, subject, existing ? rejectCreation : accountCreationAdmission(config, request, 'email'))
  if (body.expectedUserId !== undefined && body.expectedUserId !== userId)
    throw new HttpError(HTTP_STATUS.forbidden, 'Cloud account changed.')
  return { userId }
}

async function verifyAndIssue(config: ApiConfig, request: HttpRequest, body: VerifyRequest, proof: EmailOtpService, deletion: boolean) {
  const verified = await proof.verify(body.challengeId, body.code, accountCreationScope(request.headers).network)
  if (!verified) throw new HttpError(HTTP_STATUS.unauthorized, 'Invalid or expired email code.')
  const { userId, bearer } = await resolveOwner(config, request, body, verified.subject, deletion)
  await requireAccountNotDeleting(config, userId)
  const store = sessionStore(config)
  const session = await issueSession(store, userId, Date.now(), 'registered')
  if (bearer) {
    try { await sessionPrincipal(store, bearer) }
    catch (error) { await revokeSession(store, session.refreshToken); throw error }
  }
  return { ...session, accountKind: 'registered' as const }
}

function otpErrorResponse(error: EmailOtpError, origin: string | undefined) {
  if (error.reason === 'invalid-email') return response(HTTP_STATUS.badRequest, { error: 'Enter a valid email address.' }, origin)
  if (error.reason === 'throttled') return response(HTTP_STATUS.tooManyRequests, { error: 'Too many attempts. Please try again later.' }, origin)
  return response(HTTP_STATUS.serviceUnavailable, { error: 'Email sign-in temporarily unavailable.' }, origin)
}

export function emailOtpHandler(action: 'start' | 'verify') {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      const web = deletionOrigin(request)
      origin = web ?? allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
      if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
      enforceAvailable(request, web !== undefined)
      const config = getConfig()
      const body = await readBody(request, MAX_BODY_CHARS)
      if (action === 'start') {
        if (Object.keys(body).length !== 1 || typeof body.email !== 'string')
          throw new HttpError(HTTP_STATUS.badRequest, 'Invalid email request.')
        const result = await otpService(config).start(body.email, accountCreationScope(request.headers).network)
        return response(HTTP_STATUS.ok, result, origin)
      }
      return response(HTTP_STATUS.ok, await verifyAndIssue(config, request, parseVerify(body), otpService(config), web !== undefined), origin)
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      if (error instanceof EmailOtpError && error.reason !== 'unavailable') return otpErrorResponse(error, origin)
      logBackendException(context, 'Email sign-in operation failed', error, action)
      return response(HTTP_STATUS.serviceUnavailable, { error: 'Email sign-in temporarily unavailable.' }, origin)
    }
  }
}
for (const action of ['start', 'verify'] as const) {
  registerHttp(`trackForgeEmailOtp-${action}`, { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
    route: `trackforge/auth/email/${action}`, handler: emailOtpHandler(action) })
}
