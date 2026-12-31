import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createServer } from 'vite'
import { sourceRevision } from './sourceRevision.mjs'

const JSON_INDENT = 2
const HELP = `Usage: npm run qa:drift:reference -- [--input path] [--out path]
  --input PATH    Drift layout JSON or saved Drift collection. Defaults to both presets.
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

async function run({ input, out }) {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
    logLevel: 'error',
  })
  try {
    const { buildDriftReferenceReport, driftReferencePresets, readDriftReferenceInput } =
      await server.ssrLoadModule('/qa/optimization/driftReferenceReport.ts')
    const courses = input === undefined ? driftReferencePresets : readDriftReferenceInput(await readFile(input, 'utf8'))
    const report = buildDriftReferenceReport(courses, await sourceRevision())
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
  input: { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean', short: 'h' },
} })
if (values.help) console.log(HELP)
else await run(values)
