import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createServer } from 'vite'
import { captureRace } from './race-preview-capture.mjs'
import { writeReport } from './race-preview-report.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const VIEWPORTS = { phone: { width: 844, height: 390 }, portrait: { width: 390, height: 844 }, hd: { width: 1920, height: 1080 } }
const DEFAULTS = { track: 'Greenway GP', lighting: 'day', weather: 'clear', quality: 'medium', seed: 0x6ba344, seconds: 8, frames: 12 }
const LIMITS = { progressMin: .01, progressMax: .95, secondsMax: 120, seedMax: 0xffffffff, framesMax: 30 }
const PROCESS_ARGUMENTS = 2
const FLAGS = ['track', 'file', 'lighting', 'weather', 'quality', 'seed', 'seconds', 'progress', 'frames', 'size', 'out', 'baseline', 'url']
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
    frames: numberValue('frames', values.frames ?? baseline?.captureFrames ?? DEFAULTS.frames, 0, LIMITS.framesMax, true),
    output: resolve(values.out ?? resolve(ROOT, 'qa/results/race-preview', now.toISOString().replace(/[:.]/g, '-'))),
    baseline, baselineDirectory: values.baseline ? resolve(values.baseline) : undefined,
    url: values.url ? localUrl(values.url) : undefined,
    software: values.software ?? baseline?.software ?? false,
  }
}

async function loadOptions(args) {
  const { values } = parseArgs({ args, options: OPTIONS, strict: true, allowPositionals: false })
  if (values.help) return null
  const baseline = values.baseline ? JSON.parse(await readFile(resolve(values.baseline, 'report.json'), 'utf8')) : undefined
  if (baseline && (baseline.schemaVersion !== 1 || !baseline.result?.targetReached)) throw new Error('Baseline is not a successful race preview report')
  return optionsFor(values, baseline)
}

async function startServer() {
  const server = await createServer({ root: ROOT, server: { host: '127.0.0.1', port: 0, strictPort: true }, logLevel: 'warn' })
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

async function run(options) {
  await mkdir(dirname(options.output), { recursive: true })
  await mkdir(options.output)
  let server, browser
  try {
    const local = options.url ? { url: options.url } : await startServer()
    server = local.server
    browser = await chromium.launch({ executablePath: process.env.TRACKFORGE_CHROMIUM_EXECUTABLE, args: options.software ? ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] : [] })
    const capture = await captureRace(browser, { ...options, url: local.url })
    const manifest = { ...capture, sourceFile: options.file, captureFrames: options.frames, software: options.software, revision: server ? sourceRevision() : null, browserVersion: browser.version() }
    await writeReport(options.output, manifest, options.baselineDirectory)
    console.log(`Race preview saved: ${resolve(options.output, 'index.html')}`)
    if (!manifest.result.targetReached || manifest.errors.length) throw new Error('Race preview did not reach its target cleanly; inspect report.json')
  } catch (error) {
    await writeFile(resolve(options.output, 'failure.txt'), `${error.stack ?? error}\n`)
    throw error
  } finally {
    try { await browser?.close() } finally { await server?.close() }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = await loadOptions(process.argv.slice(PROCESS_ARGUMENTS))
    if (options) await run(options)
    else console.log(USAGE)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
