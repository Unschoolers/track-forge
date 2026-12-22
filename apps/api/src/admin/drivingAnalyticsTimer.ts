import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { getConfig } from '../infrastructure/config.js'
import { registerTimer } from '../infrastructure/monitoredFunctions.js'
import { projectDrivingAnalytics } from './drivingAnalytics.js'

registerTimer('trackForgeProjectDrivingAnalytics', {
  // The prior UTC day is closed after the driving submission window.
  schedule: '0 15 0 * * *',
  handler: async () => {
    if (process.env.TRACKFORGE_ENABLED !== 'true') return
    const config = getConfig()
    await projectDrivingAnalytics(cosmosContainer(config, 'players'), cosmosContainer(config, 'analytics'), Date.now())
  },
})
