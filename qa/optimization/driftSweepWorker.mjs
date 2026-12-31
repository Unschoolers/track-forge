import { parentPort } from 'node:worker_threads'
import { createServer } from 'vite'

if (!parentPort) throw new Error('Expected a Drift simulation worker')
const port = parentPort
const server = await createServer({
  server: { middlewareMode: true, hmr: false, watch: null, ws: false },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom', logLevel: 'error',
})
const { measureDriftBuilds } = await server.ssrLoadModule('/qa/lanes/driftReference.ts')
const { driftPanels } = await server.ssrLoadModule('/qa/optimization/driftTuningStudy.ts')

port.on('message', ({ id, task }) => {
  try {
    const { layout, car, builds, panel } = task
    if (!Object.hasOwn(driftPanels, panel)) throw new Error('Unknown Drift driver panel')
    const result = measureDriftBuilds(layout, car, builds, driftPanels[panel])
    port.postMessage({ type: 'result', id, result })
  } catch (error) {
    port.postMessage({ type: 'error', id, error: String(error) })
  }
})
port.postMessage({ type: 'ready' })
