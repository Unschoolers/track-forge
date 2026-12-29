import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { DEFAULT_WEATHER, isWeatherId } from '../../src/domain/race/weather.ts'
import { launchSceneBrowser, startLocalServer } from '../scene-check/run.mjs'
import { writeAtlasInBrowser } from './atlas.mjs'
import { capturePlan, captureReview, digest } from './district-review-captures.mjs'
import { environmentCourse } from './environment-course.mjs'
import { loadReviewRuntime, prepareReviewCourse } from './review-course.mjs'
import { withVisualResources } from './resource-guard.mjs'

export { checkReviewCaptures } from './district-review-captures.mjs'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const JSON_INDENT = 2
const ARGUMENTS = 2
const OPTIONS = {
  environment: { type: 'string' }, track: { type: 'string' }, recipe: { type: 'string' }, out: { type: 'string' },
  viewport: { type: 'string', default: '844x390' },
  view: { type: 'string', default: 'both' },
  weather: { type: 'string' },
  'recipe-only': { type: 'boolean' }, 'compare-source': { type: 'boolean' },
  measure: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
}
const HELP = `Usage: node qa/visual/district-review.mjs --environment ID|all [options]
       node qa/visual/district-review.mjs --track COURSE --recipe RECIPE.json [options]
  --environment ID   Generate a course and art atlas for grass, cityscape, desert, kids-room or all.
  --out DIR          A fresh review folder (default qa/results/district-review/<time>).
  --recipe-only      Check and export the course and any brush recipe without Chromium.
  --compare-source   Include matching original day/night captures.
  --view editor|race|both (default both)
  --weather clear|thunderstorm|snowstorm|all (race only, defaults to all for all environments and clear otherwise)
  --viewport 844x390  CSS pixels at DPR 1.
  --measure          Record race CPU and WebGL samples.
  CHROMIUM_PATH      Optional Chromium executable.`

function validateInput(values) {
  if (values.environment !== undefined && (values.track !== undefined || values.recipe !== undefined)) {
    throw new Error('--environment cannot be combined with --track or --recipe')
  }
  if (!values.environment?.trim() && !(values.track?.trim() && values.recipe?.trim())) {
    throw new Error('--environment or both --track and --recipe are required')
  }
}

function validateReviewOptions(values) {
  validateInput(values)
  if (!['editor', 'race', 'both'].includes(values.view)) throw new Error('--view expects editor, race, or both')
  if (values.measure && (values.view === 'editor' || values['recipe-only'])) throw new Error('--measure requires a race capture')
  if (values['compare-source'] && values['recipe-only']) throw new Error('--compare-source requires scene capture')
  if (values.weather !== undefined && values.weather !== 'all' && !isWeatherId(values.weather)) {
    throw new Error('--weather expects clear, thunderstorm, snowstorm, or all')
  }
  if (values.weather !== undefined && values.view === 'editor') throw new Error('--weather requires a race capture')
}

function parseViewport(value) {
  const viewport = /^(\d{2,4})x(\d{2,4})$/i.exec(value)
  if (!viewport || !Number(viewport[1]) || !Number(viewport[2])) throw new Error('--viewport expects WIDTHxHEIGHT in CSS pixels')
  return { width: Number(viewport[1]), height: Number(viewport[2]) }
}

export function parseReviewOptions(args, cwd = process.cwd(), now = new Date()) {
  const { values } = parseArgs({ args, options: OPTIONS, strict: true, allowPositionals: false })
  if (values.help) return null
  validateReviewOptions(values)
  const timestamp = now.toISOString().replace(/[:.]/g, '-')
  return {
    ...(values.environment ? { environment: values.environment } : { track: resolve(cwd, values.track), recipe: resolve(cwd, values.recipe) }),
    output: values.out ? resolve(cwd, values.out) : join(ROOT, 'qa/results/district-review', timestamp),
    view: values.view, viewport: parseViewport(values.viewport),
    weather: values.weather ?? (values.environment === 'all' ? 'all' : DEFAULT_WEATHER),
    recipeOnly: Boolean(values['recipe-only']), compareSource: Boolean(values['compare-source']), measure: Boolean(values.measure),
  }
}

function toExport(course) {
  return Buffer.from(`${JSON.stringify(course)}\n`)
}

async function prepareReview(options, server) {
  if (options.environment) return environmentCourse(server, options.environment)
  const [input, recipeJson, runtime] = await Promise.all([
    readFile(options.track), readFile(options.recipe, 'utf8'), loadReviewRuntime(server),
  ])
  const course = await prepareReviewCourse(input.toString('utf8'), JSON.parse(recipeJson), runtime)
  return { ...course, inputHash: digest(input) }
}

function writeJson(output, file, value) {
  return writeFile(join(output, file), `${JSON.stringify(value, null, JSON_INDENT)}\n`, { flag: 'wx' })
}

async function buildReview(options, local, browser) {
  const { source, candidate, summary, recipe, inputHash } = await prepareReview(options, local.server)
  if (recipe === null && options.compareSource) throw new Error(`No painted layer to compare for ${summary.environment}`)
  const copies = { source: toExport(source) }
  if (candidate !== source) copies.painted = toExport(candidate)
  if (recipe) await writeJson(options.output, 'recipe.json', recipe)
  for (const [subject, content] of Object.entries(copies)) {
    await writeFile(join(options.output, `${subject}.trackforge`), content, { flag: 'wx' })
  }
  const plan = capturePlan(options)
  const result = {
    schemaVersion: 1, ...(inputHash ? { inputHash } : { generated: true }), summary,
    courseHashes: Object.fromEntries(Object.entries(copies).map(([subject, content]) => [subject, digest(content)])),
    capturePlan: plan, captures: [],
  }
  try {
    if (browser && options.environment) await writeAtlasInBrowser(browser, local.url, options.output, options.environment)
    if (browser) result.captures = await captureReview(browser, { ...options, url: local.url, repo: ROOT }, copies, plan)
  } catch (error) {
    await writeJson(options.output, 'review.json', { ...result, captureError: errorMessage(error) })
    throw error
  }
  if (inputHash) {
    if (digest(await readFile(options.track)) !== inputHash) throw new Error('Original course changed during review')
    result.sourceUnchanged = true
  }
  await writeJson(options.output, 'review.json', result)
  console.log(`Appearance review saved to ${options.output}`)
  return result
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

async function matrixEntry(environment, options, local, browser) {
  const output = join(options.output, environment)
  await mkdir(output)
  try {
    const review = await buildReview({ ...options, environment, output }, local, browser)
    return { environment, status: 'passed', review: `${environment}/review.json`,
      gallery: browser ? `${environment}/index.html` : null, coverage: review.summary, captures: review.captures.length }
  } catch (error) {
    return { environment, status: 'failed', directory: environment, error: errorMessage(error) }
  }
}

async function buildMatrix(options, local, browser) {
  const { reviewEnvironmentIds } = await local.server.ssrLoadModule('/qa/visual/environmentContract.ts')
  const entries = []
  for (const id of reviewEnvironmentIds) entries.push(await matrixEntry(id, options, local, browser))
  const failures = entries.filter(entry => entry.status === 'failed')
  const report = { schemaVersion: 1, recipeOnly: options.recipeOnly, capturePlan: capturePlan(options), ok: !failures.length, entries }
  await writeJson(options.output, 'review.json', report)
  if (browser) await writeFile(join(options.output, 'index.html'), matrixGallery(entries), { flag: 'wx' })
  if (failures.length) {
    throw new Error(`Review failed in ${failures.map(entry => entry.environment).join(', ')}. See ${join(options.output, 'review.json')}`)
  }
  return report
}

function matrixGallery(entries) {
  const links = entries.map(({ environment, status, gallery, review }) => gallery
    ? `<li><a href="${gallery}">${environment}</a> · <a href="${review}">Coverage</a></li>`
    : `<li>${environment} · ${status}</li>`)
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Environment reviews</title><h1>Environment reviews</h1><p><a href="review.json">Matrix results</a></p><ul>${links.join('')}</ul></html>`
}

export async function runReview(options) {
  // One lease covers the entire matrix, including atlas and scene captures.
  if (options.recipeOnly) return prepareAndCapture(options)
  return withVisualResources(options.output, () => prepareAndCapture(options))
}

async function prepareAndCapture(options) {
  await mkdir(dirname(options.output), { recursive: true })
  await mkdir(options.output)
  const local = await startLocalServer(ROOT)
  let browser
  try {
    if (!options.recipeOnly) browser = await launchSceneBrowser()
    return await (options.environment === 'all' ? buildMatrix(options, local, browser) : buildReview(options, local, browser))
  } finally {
    try {
      await browser?.close()
    } finally {
      await local.server.close()
    }
  }
}

if (import.meta.main) {
  try {
    const options = parseReviewOptions(process.argv.slice(ARGUMENTS))
    if (options) await runReview(options)
    else console.log(HELP)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
