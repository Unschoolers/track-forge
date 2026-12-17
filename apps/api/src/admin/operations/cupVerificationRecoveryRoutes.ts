import { VerifierUnavailable } from '../../verification/verifierFailure.js'
import { logBackendException } from '../../infrastructure/backendException.js'
import { logOperationFailure } from '../../infrastructure/operationFailureTelemetry.js'
import { registerHttp } from '../../infrastructure/monitoredFunctions.js'
import { getConfig } from '../../infrastructure/config.js'
import { HttpError, readBody, response } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { configuredAdminOwner } from '../adminIdentity.js'
import { createAdminRouteHandler } from '../adminRoute.js'
import { cosmosPracticeProofStore, requirePracticeProof } from '../../cups/cupPracticeProofStore.js'
import { createPracticeProofProcessor } from '../../cups/cupPracticeProof.js'
import { assertPracticeRetry, describePracticeRecovery, retireObsoletePractice } from '../../cups/cupPracticeRecovery.js'
import { physicsVersion } from '../../verification/replayVerification.js'
import { isDigest } from '../../tracks/trackBackup.js'

const MAX_BODY_CHARS = 512

function recoveryReference(body: Record<string, unknown>, userId: string) {
  if (Object.keys(body).length !== 3 || !isDigest(body.draftId) ||
      typeof body.sessionId !== 'string' || !/^[a-f0-9-]{36}$/.test(body.sessionId))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid private practice recovery reference.')
  return { userId, draftId: body.draftId, sessionId: body.sessionId }
}

export const adminCupVerificationRecoveryHandler = createAdminRouteHandler({
  methods: ['POST'], errorMessage: 'Private practice recovery unavailable.',
  handle: async (request, context, origin) => {
    const body = await readBody(request, MAX_BODY_CHARS)
    const userId = configuredAdminOwner().subject
    const config = getConfig()
    const store = cosmosPracticeProofStore(config)
    const version = await physicsVersion()
    if (body.action === 'read' && Object.keys(body).length === 1) {
      const current = await store.read(userId)
      return response(HTTP_STATUS.ok, { schemaVersion: 1, physicsVersion: version,
        job: describePracticeRecovery(current?.job, version, Date.now()) }, origin)
    }
    if (body.action !== 'retry' && body.action !== 'retire')
      throw new HttpError(HTTP_STATUS.badRequest, 'Invalid private practice recovery action.')
    const ref = recoveryReference(body, userId)
    const job = requirePracticeProof((await store.read(userId))?.job, ref)
    // The configured owner is the only possible actor. Record the action without input tape or credentials.
    if (body.action === 'retry') {
      assertPracticeRetry(job, version, Date.now())
      context.log('Admin private practice retry', { sessionId: ref.sessionId, draftId: ref.draftId })
      try { await createPracticeProofProcessor(config, store).process(ref) }
      catch (error) {
        if (!(error instanceof VerifierUnavailable)) throw error
        logBackendException(context, 'Private practice recovery unavailable.', error)
        logOperationFailure(context, 'request', error)
        return response(error.status, { error: error.adminMessage() }, origin)
      }
    } else {
      await retireObsoletePractice(store, ref, version, Date.now())
      context.log('Admin private practice retirement', { sessionId: ref.sessionId, draftId: ref.draftId })
    }
    const current = await store.read(userId)
    return response(HTTP_STATUS.ok, { schemaVersion: 1, physicsVersion: version,
      job: describePracticeRecovery(current?.job, version, Date.now()) }, origin)
  },
})

registerHttp('trackForgeAdminCupVerificationRecovery', {
  methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/operations/cup-verification', handler: adminCupVerificationRecoveryHandler,
})
