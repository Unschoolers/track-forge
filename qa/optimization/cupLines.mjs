import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { createServer } from 'vite'
import { sourceRevision } from './sourceRevision.mjs'

const PERCENT = 100
const JSON_INDENT = 2
const { values } = parseArgs({ options: {
  race: { type: 'string' }, drift: { type: 'string' }, car: { type: 'string', default: 'blue' },
  laps: { type: 'string', default: '1' }, help: { type: 'boolean', short: 'h' },
} })
const usage = 'npm run qa:cup:lines -- --race TRACK --drift LAYOUT [--car blue] [--laps 1]'

async function run() {
  if (!values.race || !values.drift) throw new Error(usage)
  const [race, drift] = await Promise.all([readFile(values.race, 'utf8'), readFile(values.drift, 'utf8')])
  const server = await createServer({ server: { middlewareMode: true, hmr: false, watch: null, ws: false }, appType: 'custom', logLevel: 'error' })
  try {
    const { comparisonScopes, compareCupLines } = await server.ssrLoadModule('/qa/optimization/cupLineComparison.ts')
    const scopes = await comparisonScopes(race, drift, values.car, Number(values.laps))
    const revision = await sourceRevision({ paths: ['src', 'qa/optimization'], label: 'cup' })
    const result = compareCupLines(scopes, (index, completed, budget) => {
      console.error(index === 0 ? 'Race' : 'Drift', `${Math.floor(completed * PERCENT / budget)}%`, completed, '/', budget)
    })
    console.log(JSON.stringify({ revision, car: values.car, laps: scopes.map(scope => scope.settings.laps), ...result }, null, JSON_INDENT))
  } finally {
    await server.close()
  }
}

if (values.help) console.log(usage)
else await run()
