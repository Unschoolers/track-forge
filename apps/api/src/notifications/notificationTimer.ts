import type { ApiConfig } from '../infrastructure/config.js'
import { getConfig } from '../infrastructure/config.js'
import { registerTimer } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { configuredFcmProvider } from './fcmProvider.js'
import { activePushDevice, listPushDeviceIds, removePushDeviceRevision } from './pushDeviceStore.js'
import { readyNotificationJobs, replaceNotificationJob } from './notificationStore.js'
import { dispatchNotificationJob, type NotificationDispatchPort } from './notificationDispatch.js'

function dispatchPort(config: ApiConfig): NotificationDispatchPort {
  return {
    now: Date.now,
    checkpoint: (job, now) => replaceNotificationJob(config, job, now),
    deviceIds: (after, audienceAt, now, recipientId) => listPushDeviceIds(config, after, audienceAt, now, recipientId),
    activeDevice: (id, audienceAt, now) => activePushDevice(config, id, audienceAt, now),
    removeDevice: async device => { await removePushDeviceRevision(config, device) },
  }
}

registerTimer('trackForgePushNotificationDispatch', {
  schedule: '0 * * * * *',
  async handler(_timer, context) {
    if (process.env.TRACKFORGE_ENABLED !== 'true') return
    const config = getConfig()
    const jobs = await readyNotificationJobs(config, Date.now())
    if (!jobs.length) return
    const provider = await configuredFcmProvider().catch(error => {
      logBackendException(context, 'FCM authorization unavailable', error)
      return undefined
    })
    const port = dispatchPort(config)
    for (const job of jobs) {
      try { await dispatchNotificationJob(port, provider, job) }
      catch (error) { logBackendException(context, 'Notification dispatch checkpoint failed', error) }
    }
  },
})
