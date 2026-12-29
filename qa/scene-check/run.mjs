import { visualCacheDirectory, withVisualResources } from '../visual/resource-guard.mjs'
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createServer } from 'vite'
import { captureScene, scenarioFor } from './capture.mjs'
import { lakesideExport } from './fixture.mjs'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const ARGUMENTS = 2
const JSON_INDENT = 2
const OPTIONS = {
  track: { type: 'string' },
  out: { type: 'string' },
  view: { type: 'string', default: 'both' },
  viewport: { type: 'string', default: '844x390' },
  repo: { type: 'string', default: ROOT },
  night: { type: 'boolean' },
  measure: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
}

const HELP = `Usage: node qa/scene-check/run.mjs [options]
  --track PATH          Track export. The default is a synthetic Lakeside course.
  --out DIR             New output directory. Defaults to qa/results/scene-check/<time>.
  --view editor|race|both
  --viewport 844x390    CSS pixels at DPR 1.
  --night               Capture the night palette.
  --measure             Record race CPU times and steady-state WebGL calls.
  --repo PATH           Use another checked-out Track Forge revision.
  CHROMIUM_PATH         Optional Chromium executable.`

function parseOptions(args) {
  const { values } = parseArgs({ args, options: OPTIONS, strict: true, allowPositionals: false })
  if (values.help) return null
  if (!['editor', 'race', 'both'].includes(values.view)) throw new Error('--view expects editor, race, or both')
  if (values.measure && values.view === 'editor') throw new Error('--measure requires a race capture')
  const viewport = /^(\d{2,4})x(\d{2,4})$/i.exec(values.viewport)
  if (!viewport || Number(viewport[1]) === 0 || Number(viewport[2]) === 0) throw new Error('--viewport expects WIDTHxHEIGHT in CSS pixels')
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  return {
    output: resolve(values.out ?? join(ROOT, 'qa/results/scene-check', timestamp)),
    track: values.track,
    repo: resolve(values.repo),
    viewport: { width: Number(viewport[1]), height: Number(viewport[2]) },
    view: values.view,
    lighting: values.night ? 'night' : 'day',
    measure: values.measure ?? false,
  }
}

function sourceRevision(repo) {
  const runGit = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
  return { commit: runGit(['rev-parse', 'HEAD']), dirty: Boolean(runGit(['status', '--porcelain', '--', '.', ':(exclude,top)node_modules'])) }
}

export async function startLocalServer(repo) {
  const server = await createServer({
    root: repo, cacheDir: visualCacheDirectory(repo),
    server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false, watch: null, forwardConsole: false },
    logLevel: 'warn',
  })
  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Vite did not start a loopback HTTP listener')
    return { server, url: `http://127.0.0.1:${address.port}` }
  } catch (error) {
    await server.close()
    throw error
  }
}

async function withSceneReport(options, content, capture) {
  const fingerprint = createHash('sha256').update(content).digest('hex')
  const report = {
    schemaVersion: 1, revision: sourceRevision(options.repo),
    scenario: scenarioFor(null, fingerprint, options), captures: {}, errors: [],
  }
  await mkdir(dirname(options.output), { recursive: true })
  await mkdir(options.output)
  try {
    await capture(report)
    console.log(`Scene capture saved to ${options.output}`)
    return report
  } catch (error) {
    if (!report.errors.includes(error.message)) report.errors.push(error.message)
    throw error
  } finally {
    await writeFile(join(options.output, 'report.json'), `${JSON.stringify(report, null, JSON_INDENT)}\n`)
  }
}

export function launchSceneBrowser() {
  return chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? process.env.TRACKFORGE_CHROMIUM_EXECUTABLE,
    args: ['--enable-unsafe-swiftshader'],
  })
}

async function captureWithReport(browser, options, content, report) {
  report.browserVersion = browser.version()
  await captureScene(browser, options, content.toString('utf8'), report)
}

export function captureInDirectory(browser, options, content) {
  return withSceneReport(options, content, report => captureWithReport(browser, options, content, report))
}

async function run(options) {
  const content = options.track ? await readFile(options.track) : lakesideExport()
  return withSceneReport(options, content, async report => {
    const local = await startLocalServer(options.repo)
    let browser
    try {
      browser = await launchSceneBrowser()
      await captureWithReport(browser, { ...options, url: local.url }, content, report)
    } finally {
      try {
        await browser?.close()
      } finally {
        await local.server.close()
      }
    }
  })
}

if (import.meta.main) {
  try {
    const options = parseOptions(process.argv.slice(ARGUMENTS))
    if (options) await withVisualResources(options.output, () => run(options))
    else console.log(HELP)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
