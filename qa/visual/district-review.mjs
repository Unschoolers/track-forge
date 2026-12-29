import { withVisualResources } from './resource-guard.mjs'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { captureInDirectory, launchSceneBrowser, startLocalServer } from '../scene-check/run.mjs'
import { writeAtlas } from './atlas.mjs'
import { environmentCourse } from './environment-course.mjs'
import { loadReviewRuntime, prepareReviewCourse } from './review-course.mjs'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const VIEWS = ['editor', 'race']
const LIGHTING = ['day', 'night']
const JSON_INDENT = 2
const ARGUMENTS = 2
const OPTIONS = {
  environment: { type: 'string' }, track: { type: 'string' }, recipe: { type: 'string' }, out: { type: 'string' },
  viewport: { type: 'string', default: '844x390' },
  view: { type: 'string', default: 'both' },
  'recipe-only': { type: 'boolean' }, 'compare-source': { type: 'boolean' },
  measure: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
}
const HELP = `Usage: node qa/visual/district-review.mjs --environment ID [options]
       node qa/visual/district-review.mjs --track COURSE --recipe RECIPE.json [options]
  --environment ID   Generate a course and art atlas for grass, cityscape, desert or kids-room.
  --out DIR          A fresh review folder (default qa/results/district-review/<time>).
  --recipe-only      Check and export the course and any brush recipe without Chromium.
  --compare-source   Include matching original day/night captures.
  --view editor|race|both (default both)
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
    recipeOnly: Boolean(values['recipe-only']), compareSource: Boolean(values['compare-source']), measure: Boolean(values.measure),
  }
}

function digest(content) {
  return createHash('sha256').update(content).digest('hex')
}

function toExport(course) {
  return Buffer.from(`${JSON.stringify(course)}\n`)
}

function comparable(report) {
  const { lighting: _lighting, trackFingerprint: _fingerprint, ...scenario } = report.scenario
  return { scenario, browserVersion: report.browserVersion, revision: report.revision, captures: report.captures }
}

function checkLightingPair(subject, recordedPairs) {
  const day = recordedPairs.get(`${subject}/day`)
  const night = recordedPairs.get(`${subject}/night`)
  if (!day || !night) throw new Error(`Missing day/night pair for ${subject}`)
  for (const view of new Set([...Object.keys(day.images), ...Object.keys(night.images)])) {
    if (!day.images[view] || !night.images[view]) throw new Error(`Missing day/night image for ${subject}/${view}`)
    if (day.images[view].sha256 === night.images[view].sha256) throw new Error(`Identical day/night images for ${subject}/${view}`)
  }
}

export function checkReviewCaptures(captures, fingerprints) {
  if (!captures.length) throw new Error('No captures to verify')
  const baseline = comparable(captures[0].report)
  const recordedPairs = new Map()
  for (const { subject, mode, report, images } of captures) {
    if (report.scenario.lighting !== mode || report.scenario.trackFingerprint !== fingerprints[subject] ||
        !isDeepStrictEqual(comparable(report), baseline) || report.errors.length) {
      throw new Error(`Unmatched scene ${subject}/${mode}; check camera, grid, fingerprint, browser and settings`)
    }
    if (!Object.keys(images).length) throw new Error(`No images for ${subject}/${mode}`)
    const key = `${subject}/${mode}`
    if (recordedPairs.has(key)) throw new Error(`Duplicate capture ${key}`)
    recordedPairs.set(key, { images })
  }
  for (const subject of Object.keys(fingerprints)) checkLightingPair(subject, recordedPairs)
}

async function captureImages(browser, options, localUrl, { subject, mode, content }) {
  const directory = `${subject}-${mode}`
  const output = join(options.output, directory)
  const report = await captureInDirectory(browser, { ...options, repo: ROOT, url: localUrl, output, lighting: mode }, content)
  const images = {}
  for (const view of VIEWS) {
    if (!report.captures[view]) continue
    const file = `${view}.png`
    images[view] = { path: `${directory}/${file}`, sha256: digest(await readFile(join(output, file))) }
  }
  return { subject, mode, report, images }
}

async function capturePair(browser, options, url, subject, content) {
  const captures = []
  for (const mode of LIGHTING) captures.push(await captureImages(browser, options, url, { subject, mode, content }))
  return captures
}

function comparisonImages(captures, subject, mode) {
  const capture = captures.find(item => item.subject === subject && item.mode === mode)
  if (!capture) return ''
  return VIEWS.filter(view => capture.images[view]).map(view => {
    const path = capture.images[view].path
    return `<figure><img src="${path}" alt="${subject} ${mode} ${view}"><figcaption>${subject} · ${mode} · ${view} · <a href="${path}">Full image</a></figcaption></figure>`
  }).join('')
}

function reviewGallery(captures, subjects, environment) {
  const atlas = environment ? `<p><a href="atlas.png">${environment} art atlas</a> · <a href="atlas.json">Frame checks</a></p>` : ''
  const pairs = subjects.map(subject => `<section><h2>${subject}</h2><div class="pair">${LIGHTING.map(mode => `<div>${comparisonImages(captures, subject, mode)}</div>`).join('')}</div></section>`)
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Appearance review</title><style>
body{margin:clamp(12px,3vw,44px);font:16px system-ui;background:#12151b;color:#e6e9ef}h1,h2{margin:0 0 12px}section{margin-top:30px}.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr));gap:12px}figure{margin:0 0 20px}img{display:block;width:100%;max-height:85vh;object-fit:contain;background:#0b0d10}figcaption{padding:8px 0;color:#bac1ce}a{color:#f9ae62}</style><h1>Appearance review</h1><p>Matched day/night views at the same camera and starting grid. <a href="review.json">Review details</a></p>${atlas}${pairs.join('')}</html>`
}

async function captureReview(options, local, copies) {
  if (options.environment) await writeAtlas(local.url, options.output, options.environment)
  const browser = await launchSceneBrowser()
  try {
    const captures = []
    const subjects = options.compareSource || !copies.painted ? Object.keys(copies) : ['painted']
    for (const subject of subjects) captures.push(...await capturePair(browser, options, local.url, subject, copies[subject]))
    const fingerprints = Object.fromEntries(subjects.map(subject => [subject, digest(copies[subject])]))
    checkReviewCaptures(captures, fingerprints)
    await writeFile(join(options.output, 'index.html'), reviewGallery(captures, subjects, options.environment), { flag: 'wx' })
    return captures
  } finally {
    await browser.close()
  }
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

export async function runReview(options) {
  // Recipe-only mode never launches a browser. The full review acquires once
  // before Vite, including its atlas and subsequent scene capture.
  if (options.recipeOnly) return prepareAndCapture(options)
  return withVisualResources(options.output, () => prepareAndCapture(options))
}

async function prepareAndCapture(options) {
  const local = await startLocalServer(ROOT)
  try {
    const { source, candidate, summary, recipe, inputHash } = await prepareReview(options, local.server)
    if (recipe === null && options.compareSource) throw new Error(`No painted layer to compare for ${summary.environment}`)
    const copies = { source: toExport(source) }
    if (candidate !== source) copies.painted = toExport(candidate)
    await mkdir(dirname(options.output), { recursive: true })
    await mkdir(options.output)
    if (recipe) await writeJson(options.output, 'recipe.json', recipe)
    for (const [subject, content] of Object.entries(copies)) {
      await writeFile(join(options.output, `${subject}.trackforge`), content, { flag: 'wx' })
    }
    const captures = options.recipeOnly ? [] : await captureReview(options, local, copies)
    if (inputHash && digest(await readFile(options.track)) !== inputHash) throw new Error('Original course changed during review')
    const result = { schemaVersion: 1, ...(inputHash ? { sourceUnchanged: true, inputHash } : { generated: true }), summary,
      courseHashes: Object.fromEntries(Object.entries(copies).map(([subject, content]) => [subject, digest(content)])), captures }
    await writeJson(options.output, 'review.json', result)
    if (options.environment) console.log(JSON.stringify(summary))
    console.log(`Appearance review saved to ${options.output}`)
  } finally {
    await local.server.close()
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
