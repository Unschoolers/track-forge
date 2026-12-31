import { registerTimer } from '../../infrastructure/monitoredFunctions.js'
import { getConfig } from '../../infrastructure/config.js'
import { resumeOptimizations } from './cupOptimization.js'

registerTimer('trackForgeCupOptimization', {
  schedule: '0 3-58/5 * * * *',
  handler: async (_, context) => {
    if (process.env.TRACKFORGE_ENABLED === 'true') await resumeOptimizations(getConfig(), context)
  },
})
