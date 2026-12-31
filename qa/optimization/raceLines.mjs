import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createServer } from 'vite'
import { sourceRevision } from './sourceRevision.mjs'

const DEFAULT_BUDGET = 96
const DEFAULT_CAR = 'blue'
const JSON_INDENT = 2
const MICROS_PER_SECOND = 1_000_000
const HELP = `Usage: npm run qa:race:lines -- --input PATH [--input PATH...] [--car blue] [--laps 1] [--budget 96] [--goal finish|best] [--out PATH]
  --input PATH   Signed or unsigned Race track export (repeat for each round).
  --car ID       Featured car (default blue).
  --laps N       Laps per course (1–5, default 1; stages require 1).
  --budget N     Maximum attempts per course (1–2000, default 96).
  --goal MODE    Stop after the first clean finish, or search the full budget (default best).
  --out PATH     Save offline replay evidence to a new JSON file.`

const seconds = micros => micros === null ? 'no clean finish' : `${(micros / MICROS_PER_SECOND).toFixed(3)} s`

function progressPrinter() {
  let last = ''
  return progress => {
    const { phase, round, rounds, name, roundPercent, overallPercent, attempts, budget, bestMicros } = progress
    const signature = `${round}/${roundPercent}/${phase}/${bestMicros}`
    if (signature === last) return
    last = signature
    const status = phase === 'verify' ? 'replaying witness' : seconds(bestMicros)
    const description = phase === 'complete' && bestMicros !== null ? `verified offline · ${status}` : status
    console.log(`[${overallPercent}% overall] Round ${round}/${rounds} ${name} · ${roundPercent}% · ${attempts}/${budget} attempts · ${description}`)
  }
}

function printThroughput(courses, elapsedMs) {
  const attempts = courses.reduce((total, course) => total + course.attempts, 0)
  const simulated = courses.reduce((total, course) => total + course.work.simulatedTicks, 0)
  const reused = courses.reduce((total, course) => total + course.work.reusedTicks, 0)
  const duplicates = courses.reduce((total, course) => total + course.work.duplicateAttempts, 0)
  const seconds = elapsedMs / 1000
  console.log(`${attempts} attempts in ${seconds.toFixed(2)}s including verification · ${(attempts / seconds).toFixed(1)} attempts/s`)
  console.log(`Search · ${simulated} simulated ticks · ${reused} reused ticks · ${duplicates} unchanged edits skipped`)
}

function printSummary(report) {
  console.log(`Race line discovery · ${report.car} · ${report.laps} lap(s) · ${report.revision}`)
  for (const { name, seedMicros, best, attempts } of report.courses)
    console.log(`  ${name} · seed ${seconds(seedMicros)} · observed best ${seconds(best?.timeMicros ?? null)} · ${attempts} attempts`)
  console.log('Reported finishes passed the local Cup replay verifier, not an online certificate. Best times are observed, not proven optima.')
}

async function run(values) {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    appType: 'custom', logLevel: 'error',
  })
  try {
    const { buildRaceLineReport, validateRaceLineOptions } = await server.ssrLoadModule('/qa/optimization/raceLineReport.ts')
    const options = {
      revision: await sourceRevision({ paths: ['src', 'apps/api/validation', 'apps/api/src/verification/replayContract.ts', 'qa/optimization'], label: 'race' }),
      car: values.car ?? DEFAULT_CAR, laps: Number(values.laps ?? 1), budget: Number(values.budget ?? DEFAULT_BUDGET),
      goal: values.goal ?? 'best', onProgress: progressPrinter(),
    }
    const input = values.input ?? []
    validateRaceLineOptions(input.length, options)
    const sources = await Promise.all(input.map(path => readFile(path)))
    const start = performance.now()
    const report = await buildRaceLineReport(sources, options)
    printThroughput(report.courses, performance.now() - start)
    printSummary(report)
    if (values.out !== undefined) {
      const path = resolve(values.out)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, `${JSON.stringify(report, null, JSON_INDENT)}\n`, { flag: 'wx' })
      console.log(`Saved ${path}`)
    }
  } finally {
    await server.close()
  }
}

const { values } = parseArgs({ options: {
  input: { type: 'string', multiple: true }, car: { type: 'string' }, laps: { type: 'string' },
  budget: { type: 'string' }, goal: { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean', short: 'h' },
} })
if (values.help) console.log(HELP)
else await run(values)
