import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createServer } from 'vite'
import { sourceRevision } from './sourceRevision.mjs'

const DEFAULT_BUDGET = 256
const DEFAULT_CAR = 'blue'
const DEFAULT_BUILD = '5/5/5/5'
const JSON_INDENT = 2
const HELP = `Usage: npm run qa:drift:calibrate -- [--input path] [--car blue] [--build 5/5/5/5] [--budget 256] [--out path]
  --input PATH    Drift layout JSON or saved Drift collection. Defaults to both presets.
  --car ID        Featured car: blue, green, yellow or red (default blue).
  --build POINTS  Steering/rear grip/power/brake bite (default 5/5/5/5).
  --budget N      Search attempts per course and pedal mode (1–2000, default 256).
  --out PATH      Save the calibration evidence to a new JSON file.`

function parseBuild(raw) {
  const [steering, rearGrip, power, braking, extra] = raw.split('/').map(Number)
  if (extra !== undefined || [steering, rearGrip, power, braking].some(value => !Number.isInteger(value))) {
    throw new TypeError('Expected four Drift point allocations separated by /')
  }
  return { steering, rearGrip, power, braking }
}

function printSummary(report) {
  console.log(`Drift line calibration · ${report.car} · ${report.revision}`)
  for (const { name, manual, auto } of report.courses) {
    console.log(name)
    for (const [mode, result] of [['manual', manual], ['auto', auto]]) {
      const best = result.best?.points ?? 'not found'
      const holdout = result.holdout ? `${result.holdout.finishes}/${result.holdout.points.length} clean perturbations · mean ${result.holdout.mean.toFixed(1)}` : 'no holdout'
      console.log(`  ${mode} · seed ${result.bestSeedPoints ?? 'not found'} · observed peak ${best} · ${result.attempts} attempts · ${holdout}`)
    }
  }
  console.log('Peaks are attained clean-line scores, not proven optima. Holdouts only measure fixed-input sensitivity.')
}

async function run(options) {
  const { input, out } = options
  const build = parseBuild(options.build ?? DEFAULT_BUILD)
  const car = options.car ?? DEFAULT_CAR
  const budget = Number(options.budget ?? DEFAULT_BUDGET)
  const server = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    appType: 'custom', logLevel: 'error',
  })
  try {
    const { readDriftReferenceInput, driftReferencePresets } = await server.ssrLoadModule('/qa/optimization/driftReferenceReport.ts')
    const { buildDriftLineCalibrationReport } = await server.ssrLoadModule('/qa/optimization/driftLineCalibrationReport.ts')
    const courses = input === undefined ? driftReferencePresets : readDriftReferenceInput(await readFile(input, 'utf8'))
    const report = buildDriftLineCalibrationReport(courses, { revision: await sourceRevision({ paths: ['src', 'qa/lanes', 'qa/optimization', 'tests/fixtures/driftGarageLines.ts'], label: 'drift' }), car, build, budget })
    printSummary(report)
    if (out !== undefined) {
      const path = resolve(out)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, `${JSON.stringify(report, null, JSON_INDENT)}\n`, { flag: 'wx' })
      console.log(`Saved ${path}`)
    }
  } finally {
    await server.close()
  }
}

const { values } = parseArgs({ options: {
  input: { type: 'string' }, car: { type: 'string' }, build: { type: 'string' },
  budget: { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean', short: 'h' },
} })
if (values.help) console.log(HELP)
else await run(values)
