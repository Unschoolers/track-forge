import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { getConfig } from '../infrastructure/config.js'
import { registerTimer } from '../infrastructure/monitoredFunctions.js'
import { projectTuningAnalytics } from './tuningAnalytics.js'

registerTimer('trackForgeProjectTuningAnalytics', {
  schedule: '0 25 0 * * *',
  handler: async () => {
    if (process.env.TRACKFORGE_ENABLED !== 'true') return
    const config = getConfig()
    await projectTuningAnalytics(cosmosContainer(config, 'players'), cosmosContainer(config, 'analytics'), Date.now())
  },
})
