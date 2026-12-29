import { visualCacheDirectory, withVisualResources } from './resource-guard.mjs'
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createServer } from 'vite'
import { expandEditorCases } from './editor-matrix.mjs'
import { captureRace } from './race-preview-capture.mjs'
import { runBatch, workerCount } from './race-preview-batch.mjs'
import { writeBatchReport, writeEditorReport, writeReport } from './race-preview-report.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const VIEWPORTS = { phone: { width: 844, height: 390 }, portrait: { width: 390, height: 844 }, hd: { width: 1920, height: 1080 } }
const DEFAULTS = { track: 'Greenway GP', lighting: 'day', weather: 'clear', quality: 'medium', seed: 0x6ba344, seconds: 8, frames: 12 }
const LIMITS = { progressMin: .01, progressMax: .95, secondsMax: 120, seedMax: 0xffffffff, framesMax: 30 }
const PROCESS_ARGUMENTS = 2
const SCENARIO = ['track', 'file', 'lighting', 'weather', 'quality', 'seed', 'seconds', 'progress', 'frames', 'size']
const FLAGS = [...SCENARIO, 'out', 'baseline', 'url', 'batch', 'workers']
const MAX_WORKERS = 8
const EDITOR_FIELDS = ['editor', 'surface', 'input', 'size', 'quality', 'seed', 'testDrive', 'launch']
const CASE_ID = /^[a-z0-9][a-z0-9_-]*$/i
const OPTIONS = { ...Object.fromEntries(FLAGS.map(name => [name, { type: 'string' }])), software: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } }
const USAGE = [
  'Local race preview — actual browser gameplay, no production account or server.',
  'node qa/visual/race-preview.mjs [options]',
  '  --track NAME | --file PATH   built-in course (Greenway GP) or track export',
  '  --seconds N | --progress N   race seconds (8) or route fraction (0.01–0.95)',
  '  --size phone|portrait|hd     default phone',
  '  --lighting day|night --weather clear|thunderstorm|snowstorm',
  '  --quality low|medium|high --seed N',
  '  --frames N                   retain 0–30 recent frames (12; 0 for timing)',
  '  --out PATH                   new output folder (qa/results/race-preview/<time>)',
  '  --baseline DIR               reuse saved scenario, match actual track position',
  '  --batch PATH                 named race or editor cases, one report per id',
  '  --workers N                  parallel preview limit (1–8, default 1)',
  '  --url URL                    reuse loopback Vite server',
  '  --software                   request SwiftShader',
  'Open index.html in the output folder. Existing folders are never overwritten.',
].join('\n')

function enumValue(name, value, choices) {
  if (!choices.includes(value)) throw new Error(`Invalid --${name}: choose ${choices.join(', ')}`)
  return value
}

function numberValue(name, value, min, max, integer = false) {
  const number = Number(value)
  if (!String(value).trim() || !Number.isFinite(number) || number < min || number > max || (integer && !Number.isInteger(number))) {
    throw new Error(`Invalid --${name}: expected ${integer ? 'an integer' : 'a number'} from ${min} to ${max}`)
  }
  return number
}

function localUrl(value) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('--url must be the origin of a loopback dev server')
  }
  return url.origin
}

function viewportFor(size, saved) {
  if (size) return VIEWPORTS[enumValue('size', size, Object.keys(VIEWPORTS))]
  const match = Object.values(VIEWPORTS).find(v => v.width === saved?.width && v.height === saved?.height)
  if (saved && !match) throw new Error('Baseline has an unsupported viewport')
  return match ?? VIEWPORTS.phone
}

function timingFor(values, saved) {
  if (values.progress !== undefined && values.seconds !== undefined) throw new Error('Choose --seconds or --progress, not both')
  const progress = values.progress ?? (values.seconds === undefined ? saved.progress : undefined)
  if (progress !== undefined && progress !== null) return { seconds: DEFAULTS.seconds, progress: numberValue('progress', progress, LIMITS.progressMin, LIMITS.progressMax) }
  return { seconds: numberValue('seconds', values.seconds ?? saved.seconds ?? DEFAULTS.seconds, 1, LIMITS.secondsMax), progress: undefined }
}

function captureOptions(values, baseline, now) {
  return {
    frames: numberValue('frames', values.frames ?? baseline?.captureFrames ?? DEFAULTS.frames, 0, LIMITS.framesMax, true),
    output: resolve(values.out ?? resolve(ROOT, 'qa/results/race-preview', now.toISOString().replace(/[:.]/g, '-'))),
    baseline, baselineDirectory: values.baseline ? resolve(values.baseline) : undefined,
    url: values.url ? localUrl(values.url) : undefined,
    software: values.software ?? baseline?.software ?? false,
  }
}

export function optionsFor(values, baseline, now = new Date()) {
  const saved = baseline?.scenario ?? {}
  const config = { ...DEFAULTS, ...saved, ...values }
  if (values.track !== undefined && values.file !== undefined) throw new Error('Choose --track or --file, not both')
  const file = values.file ?? (values.track === undefined ? baseline?.sourceFile : undefined)
  return {
    track: config.track,
    file: file ? resolve(file) : undefined,
    lighting: enumValue('lighting', config.lighting, ['day', 'night']),
    weather: enumValue('weather', config.weather, ['clear', 'thunderstorm', 'snowstorm']),
    quality: enumValue('quality', config.quality, ['low', 'medium', 'high']),
    seed: numberValue('seed', config.seed, 0, LIMITS.seedMax, true),
    viewport: viewportFor(values.size, saved.viewport),
    ...timingFor(values, saved),
    ...captureOptions(values, baseline, now),
  }
}

function validateCase(entry, ids) {
  if (typeof entry?.id !== 'string' || !CASE_ID.test(entry.id)) throw new Error('Each race needs an alphanumeric id with optional - or _')
  const key = entry.id.toLowerCase()
  if (ids.has(key)) throw new Error(`Duplicate race id: ${entry.id}`)
  ids.add(key)
  validateFields(entry, entry.editor ? EDITOR_FIELDS : SCENARIO)
}

function validateFields(entry, fields) {
  for (const [name, value] of Object.entries(entry)) {
    if (name === 'id') continue
    if (!fields.includes(name)) throw new Error(`Invalid race field: ${name}`)
    if (typeof value === 'number' && ['seconds', 'progress', 'seed', 'frames'].includes(name)) continue
    if (typeof value !== 'string' || !value.trim()) throw new Error(`Invalid value for ${entry.id}.${name}`)
  }
}

async function readBaseline(directory) {
  if (!directory) return undefined
  const baseline = JSON.parse(await readFile(resolve(directory, 'report.json'), 'utf8'))
  if (baseline?.schemaVersion !== 1 || !baseline.result?.targetReached) throw new Error('Baseline is not a successful race preview report')
  return baseline
}

function editorJob(entry, flags) {
  if (flags.baseline) throw new Error('Editor cases do not accept a race baseline')
  const raceFlag = SCENARIO.find(name => !EDITOR_FIELDS.includes(name) && flags[name] !== undefined)
  if (raceFlag) throw new Error(`Editor cases do not accept --${raceFlag}`)
  if (entry.launch !== undefined && entry.testDrive === undefined) throw new Error('Editor launch requires a testDrive case')
  return {
    ...optionsFor(flags),
    editor: enumValue('editor', entry.editor, ['grass', 'desert', 'cityscape', 'kids-room']),
    input: enumValue('input', entry.input ?? 'touch', ['touch', 'mouse']),
    surface: enumValue('surface', entry.surface ?? 'street', ['street', 'dirt', 'ice', 'mixed']),
    testDrive: entry.testDrive === undefined ? undefined : enumValue('testDrive', entry.testDrive, ['partial', 'closed']),
    launch: entry.testDrive === undefined ? undefined : enumValue('launch', entry.launch ?? 'tap', ['tap', 'drag']),
  }
}

export async function batchOptions(values, entries) {
  if (!Array.isArray(entries) || !entries.length) throw new Error('--batch needs a non-empty JSON array')
  const cases = expandEditorCases(entries)
  const ids = new Set()
  for (const entry of cases) validateCase(entry, ids)
  const common = optionsFor(values)
  const limit = values.workers === undefined ? undefined : numberValue('workers', values.workers, 1, MAX_WORKERS, true)
  const jobs = await Promise.all(cases.map(async ({ id, ...entry }) => {
    const baseline = values.baseline && resolve(values.baseline, id)
    const flags = { ...values, ...entry, baseline, out: resolve(common.output, id) }
    if (entry.editor) return { id, ...editorJob(entry, flags) }
    return { id, ...optionsFor(flags, await readBaseline(baseline)) }
  }))
  const software = jobs[0].software
  if (jobs.some(job => job.software !== software)) throw new Error('A batch must use one Chromium rendering mode')
  return { ...common, software, jobs, workers: workerCount(jobs, limit) }
}

export async function loadOptions(args) {
  const { values } = parseArgs({ args, options: OPTIONS, strict: true, allowPositionals: false })
  if (values.help) return null
  if (values.batch !== undefined) return batchOptions(values, JSON.parse(await readFile(values.batch, 'utf8')))
  if (values.workers !== undefined) throw new Error('--workers requires --batch')
  return optionsFor(values, await readBaseline(values.baseline))
}

async function startServer() {
  const server = await createServer({ root: ROOT, cacheDir: visualCacheDirectory(ROOT), server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false, watch: null }, logLevel: 'warn' })
  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Vite did not start an HTTP listener')
    return { url: `http://127.0.0.1:${address.port}`, server }
  } catch (error) {
    await server.close()
    throw error
  }
}

function sourceRevision() {
  return { commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(), dirty: Boolean(execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).trim()) }
}

async function captureCase(options, session) {
  // A failed GPU process must not strand the rest of a batch. Share Vite,
  // release the browser and its texture allocations after every case.
  const args = options.software ? ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] : []
  const browser = await chromium.launch({ executablePath: process.env.TRACKFORGE_CHROMIUM_EXECUTABLE, args })
  try {
    await captureInBrowser(options, session, browser)
  } finally {
    await browser.close()
  }
}

async function captureInBrowser(options, { url, revision, workers }, browser) {
  const capture = await captureRace(browser, { ...options, url, workers })
  const common = { revision, browserVersion: browser.version(), workers, software: options.software }
  if (options.editor) return writeEditorReport(options.output, {
    ...capture, ...common, quality: options.quality, seed: options.seed,
  })
  const manifest = { ...capture, ...common, sourceFile: options.file, captureFrames: options.frames }
  await writeReport(options.output, manifest, options.baselineDirectory)
  if (!manifest.result.targetReached || manifest.errors.length) throw new Error('Race preview did not reach its target cleanly; inspect report.json')
}

async function captureBatch(options, session) {
  const { output, jobs, workers } = options
  const cases = await runBatch(jobs, workers, async job => {
    await mkdir(job.output)
    try {
      await captureCase(job, session)
    } catch (error) {
      await writeFile(resolve(job.output, 'failure.txt'), `${error.stack ?? error}\n`)
      throw error
    }
  })
  await writeBatchReport(output, { workers, cases })
  if (cases.some(item => !item.ok)) throw new Error(`Race preview failures. Review ${resolve(output, 'index.html')}`)
}

async function run(options) {
  await mkdir(dirname(options.output), { recursive: true })
  await mkdir(options.output)
  let server
  try {
    const local = options.url ? { url: options.url } : await startServer()
    server = local.server
    const workers = options.jobs ? workerCount(options.jobs, options.workers) : 1
    const session = { url: local.url, revision: server ? sourceRevision() : null, workers }
    if (options.jobs) await captureBatch({ ...options, workers }, session)
    else await captureCase(options, session)
    console.log(`Race preview saved: ${resolve(options.output, 'index.html')}`)
  } catch (error) {
    await writeFile(resolve(options.output, 'failure.txt'), `${error.stack ?? error}\n`)
    throw error
  } finally {
    await server?.close()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = await loadOptions(process.argv.slice(PROCESS_ARGUMENTS))
    if (options) await withVisualResources(options.output, () => run(options))
    else console.log(USAGE)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
