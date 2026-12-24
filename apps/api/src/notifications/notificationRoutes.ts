import type { HttpRequest, InvocationContext } from '@azure/functions'
import type { PushNotificationOverview } from '../../../../src/domain/notifications/pushNotificationContract.js'
import { createAdminRouteHandler } from '../admin/adminRoute.js'
import { gamePrincipal } from '../auth/auth.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { isFcmConfigured } from './fcmProvider.js'
import { decodePushCommand, manualNotificationJob, publicNotificationJob } from './notificationModel.js'
import { cancelNotificationJob, createNotificationJob, readPushRules, recentNotificationJobs, writePushRule } from './notificationStore.js'
import { decodePushDevice, registerPushDevice, unregisterPushDevice } from './pushDeviceStore.js'

async function notificationOverview(config: ApiConfig): Promise<PushNotificationOverview> {
  const [rules, jobs] = await Promise.all([readPushRules(config), recentNotificationJobs(config)])
  return { providerConfigured: isFcmConfigured(), rules, recent: jobs.map(publicNotificationJob) }
}

async function executeAdminNotificationCommand(config: ApiConfig, request: HttpRequest): Promise<void> {
  const now = Date.now()
  const command = decodePushCommand(await readBody(request), now)
  switch (command.action) {
    case 'save-rule': await writePushRule(config, command.rule); return
    case 'schedule': await createNotificationJob(config, manualNotificationJob(command, now)); return
    case 'cancel': await cancelNotificationJob(config, command.id, now)
  }
}

export const adminPushNotificationsHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'],
  errorMessage: 'Push notification administration unavailable.',
  async handle(request, _context, origin) {
    const config = getConfig()
    if (request.method === 'POST') await executeAdminNotificationCommand(config, request)
    return response(HTTP_STATUS.ok, await notificationOverview(config), origin)
  },
})

export async function pushDevicesHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.serviceUnavailable, { error: 'Cloud service temporarily unavailable.' }, origin)
    if (request.method !== 'POST' && request.method !== 'DELETE') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    const config = getConfig()
    const { userId } = await gamePrincipal(request, config.googleClientId)
    const input = decodePushDevice(await readBody(request))
    if (request.method === 'POST') await registerPushDevice(config, userId, input, Date.now())
    else await unregisterPushDevice(config, userId, input)
    return response(HTTP_STATUS.ok, { registered: request.method === 'POST' }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Push device registration failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Push device registration unavailable.' }, origin)
  }
}

registerHttp('trackForgeAdminPushNotifications', {
  route: 'trackforge/admin/push-notifications', methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', handler: adminPushNotificationsHandler,
})
registerHttp('trackForgePushDevices', {
  route: 'trackforge/push-devices', methods: ['POST', 'DELETE', 'OPTIONS'], authLevel: 'anonymous', handler: pushDevicesHandler,
})
