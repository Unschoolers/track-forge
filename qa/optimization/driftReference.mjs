import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createServer } from 'vite'
import { measurePanel, withDriftPool } from './driftSweep.mjs'
import { sourceRevision } from './sourceRevision.mjs'

const DEFAULT_WORKERS = 4
const JSON_INDENT = 2
const HELP = `Usage: npm run qa:drift:reference -- [--input path] [--out path]
  --input PATH    Drift layout JSON or saved Drift collection. Defaults to both presets.
  --tune          Compare all legal builds and validate shortlisted setups.
  --builds N      Limit --tune to N representative builds including stock.
  --workers N     Simulation workers for --tune (1–8, default 4).
  --out PATH      Save trial data to a new JSON file.`

function printSummary(report) {
  console.log(`Drift reference · ${report.revision}`)
  for (const { name, cars, laps, seconds } of report.courses) {
    console.log(`${name} (${laps} ${laps === 1 ? 'lap' : 'laps'}, ${seconds}s)`)
    for (const { car, reference, counts } of cars) {
      const score = reference ? `${reference.points} points (${reference.minPoints}–${reference.maxPoints})` : 'Reference unavailable'
      console.log(`  ${car} · ${score} · ${counts.eligible}/${counts.trials} clean scoring finishes · ${counts.eligibleProfiles} profiles (min ${report.minProfiles})`)
    }
  }
}

async function tune(server, courses, revision, options) {
  const { buildDriftTuningStudy } = await server.ssrLoadModule('/qa/optimization/driftTuningStudy.ts')
  const count = options.builds === undefined ? undefined : Number(options.builds)
  const report = await withDriftPool(Number(options.workers ?? DEFAULT_WORKERS), pool =>
    buildDriftTuningStudy(courses, revision, (...args) => measurePanel(pool, ...args), count))
  console.log(`Drift tuning · ${report.buildsPerCar} builds/car · ${report.trials} trials · ${report.revision}`)
  for (const { car, courses } of report.cars) {
    for (const { name, peaks, validation } of courses) {
      const peak = Math.max(peaks.auto?.points ?? 0, peaks.manual?.points ?? 0)
      const average = setup => setup?.mean.toFixed(1) ?? 'n/a'
      console.log(`  ${car} · ${name} · peak ${peak} · validation mean stock ${average(validation.stock)}, tuned ${average(validation.specialist)}, locked ${average(validation.locked)}`)
    }
  }
  return report
}

async function run(options) {
  const { input, out } = options
  if (!options.tune && (options.builds !== undefined || options.workers !== undefined)) {
    throw new Error('--builds and --workers require --tune')
  }
  const server = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    appType: 'custom',
    logLevel: 'error',
  })
  try {
    const { buildDriftReferenceReport, driftReferencePresets, readDriftReferenceInput } =
      await server.ssrLoadModule('/qa/optimization/driftReferenceReport.ts')
    const courses = input === undefined ? driftReferencePresets : readDriftReferenceInput(await readFile(input, 'utf8'))
    const revision = await sourceRevision()
    const report = options.tune ? await tune(server, courses, revision, options) : buildDriftReferenceReport(courses, revision)
    if (!options.tune) printSummary(report)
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
  tune: { type: 'boolean' }, builds: { type: 'string' }, workers: { type: 'string' },
  input: { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean', short: 'h' },
} })
if (values.help) console.log(HELP)
else await run(values)
