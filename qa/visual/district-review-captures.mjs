import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { DEFAULT_WEATHER, WEATHER_IDS } from '../../src/domain/race/weather.ts'
import { captureInDirectory } from '../scene-check/run.mjs'

const LIGHTING = ['day', 'night']
const VIEWS = ['editor', 'race']
const GALLERY_STYLE = `
body{margin:clamp(12px,3vw,44px);font:16px system-ui;background:#12151b;color:#e6e9ef}h1,h2{margin:0 0 12px}section{margin-top:30px}.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr));gap:12px}figure{margin:0 0 20px}img{display:block;width:100%;max-height:85vh;object-fit:contain;background:#0b0d10}figcaption{padding:8px 0;color:#bac1ce}a{color:#f9ae62}`

export function digest(content) {
  return createHash('sha256').update(content).digest('hex')
}

export function capturePlan({ view, weather }) {
  const conditions = weather === 'all' && view !== 'editor' ? WEATHER_IDS : [view === 'editor' ? DEFAULT_WEATHER : weather]
  return conditions.flatMap((condition, index) =>
    LIGHTING.map(mode => ({ mode, weather: condition, view: index ? 'race' : view })))
}

function comparable({ scenario, browserVersion, revision }) {
  const { lighting: _lighting, weather: _weather, trackFingerprint: _fingerprint, ...settings } = scenario
  return { scenario: settings, browserVersion, revision }
}

function sceneKey(subject, mode, weather) {
  return `${subject}/${mode}/${weather}`
}

function checkPair(subject, weather, pairs) {
  const day = pairs.get(sceneKey(subject, 'day', weather))
  const night = pairs.get(sceneKey(subject, 'night', weather))
  if (!day || !night) throw new Error(`Missing day/night pair for ${subject}/${weather}`)
  for (const view of new Set([...Object.keys(day.images), ...Object.keys(night.images)])) {
    if (!day.images[view] || !night.images[view]) throw new Error(`Missing day/night image for ${subject}/${weather}/${view}`)
    if (day.images[view].sha256 === night.images[view].sha256) throw new Error(`Identical day/night images for ${subject}/${weather}/${view}`)
  }
}

function checkScene(capture, fingerprints, baseline) {
  const { subject, mode, report, images, weather = DEFAULT_WEATHER } = capture
  const key = sceneKey(subject, mode, weather)
  if (report.scenario.lighting !== mode || (report.scenario.weather ?? DEFAULT_WEATHER) !== weather ||
      report.scenario.trackFingerprint !== fingerprints[subject] || report.errors.length ||
      !isDeepStrictEqual(comparable(report), baseline)) {
    throw new Error(`Unmatched scene ${key}; check lighting, weather, fingerprint, browser and settings`)
  }
  if (!Object.keys(images).length) throw new Error(`No images for ${key}`)
  return key
}

function checkSceneViews(capture, baselines) {
  const { view: requested, report, images } = capture
  const rendered = VIEWS.filter(view => report.captures[view])
  for (const view of rendered) {
    if (baselines.has(view) && !isDeepStrictEqual(report.captures[view], baselines.get(view))) {
      throw new Error(`Unmatched scene ${capture.subject}/${capture.mode}/${view}; check camera and starting grid`)
    }
    baselines.set(view, report.captures[view])
  }
  if (!requested) return
  const expected = requested === 'both' ? VIEWS : [requested]
  if (!isDeepStrictEqual(rendered, expected) || !isDeepStrictEqual(Object.keys(images), expected)) {
    throw new Error(`Missing or unexpected ${requested} view for ${capture.subject}/${capture.mode}/${capture.weather}`)
  }
}

function checkPlannedScenes(plan, subjects, recorded) {
  for (const subject of subjects) {
    for (const { mode, weather, view } of plan) {
      const key = sceneKey(subject, mode, weather)
      if (recorded.get(key)?.view !== view) throw new Error(`Missing planned ${view} view for ${key}`)
    }
  }
  if (recorded.size !== plan.length * subjects.length) throw new Error('Unexpected scene in capture matrix')
}

export function checkReviewCaptures(captures, fingerprints, plan) {
  if (!captures.length) throw new Error('No captures to verify')
  const baseline = comparable(captures[0].report)
  const viewBaselines = new Map()
  const recorded = new Map()
  for (const capture of captures) {
    const key = checkScene(capture, fingerprints, baseline)
    if (recorded.has(key)) throw new Error(`Duplicate capture ${key}`)
    checkSceneViews(capture, viewBaselines)
    recorded.set(key, capture)
  }
  const subjects = Object.keys(fingerprints)
  const weather = new Set(plan?.map(scene => scene.weather) ?? [DEFAULT_WEATHER])
  for (const subject of subjects) {
    for (const condition of weather) checkPair(subject, condition, recorded)
  }
  if (plan) checkPlannedScenes(plan, subjects, recorded)
}

async function captureImages(browser, options, scene, subject, content) {
  const { mode, view, weather } = scene
  const prefix = `${subject}-${mode}`
  const directory = weather === DEFAULT_WEATHER ? prefix : `${prefix}-${weather}`
  const output = join(options.output, directory)
  const report = await captureInDirectory(browser, { ...options, output, lighting: mode, weather, view }, content)
  const images = {}
  for (const view of VIEWS) {
    if (!report.captures[view]) continue
    const file = `${view}.png`
    images[view] = { path: `${directory}/${file}`, sha256: digest(await readFile(join(output, file))) }
  }
  return { subject, ...scene, report, images }
}

function comparisonImages(captures, subject, mode, weather) {
  const capture = captures.find(item => item.subject === subject && item.mode === mode && item.weather === weather)
  return VIEWS.filter(view => capture?.images[view]).map(view => {
    const path = capture.images[view].path
    const label = view === 'race' ? `${mode} · race · ${weather}` : `${mode} · editor`
    return `<figure><img src="${path}" loading="lazy" alt="${subject} ${label}"><figcaption>${label} · <a href="${path}">Full image</a></figcaption></figure>`
  }).join('')
}

function galleryPair(captures, subject, weather) {
  return `<div class="pair">${LIGHTING.map(mode => `<div>${comparisonImages(captures, subject, mode, weather)}</div>`).join('')}</div>`
}

function reviewGallery(captures, subjects, { environment, view }, plan) {
  const atlas = environment ? `<p><a href="atlas.png">${environment} art atlas</a> · <a href="atlas.json">Frame checks</a></p>` : ''
  const weather = new Set(plan.map(scene => scene.weather))
  const pairs = subjects.map(subject => `<section><h2>${subject}</h2>${[...weather].map(condition => galleryPair(captures, subject, condition)).join('')}</section>`)
  const scope = view === 'editor' ? 'Matched day and night editor views.' : 'Matched day and night views. Race images show the starting grid.'
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Appearance review</title><style>${GALLERY_STYLE}</style><h1>Appearance review</h1><p>${scope} <a href="review.json">Review details</a></p>${atlas}${pairs.join('')}</html>`
}

export async function captureReview(browser, options, copies, plan) {
  const captures = []
  const subjects = options.compareSource || !copies.painted ? Object.keys(copies) : ['painted']
  for (const subject of subjects) {
    for (const scene of plan) captures.push(await captureImages(browser, options, scene, subject, copies[subject]))
  }
  const fingerprints = Object.fromEntries(subjects.map(subject => [subject, digest(copies[subject])]))
  checkReviewCaptures(captures, fingerprints, plan)
  await writeFile(join(options.output, 'index.html'), reviewGallery(captures, subjects, options, plan), { flag: 'wx' })
  return captures
}
