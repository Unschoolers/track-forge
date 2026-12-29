import { chromium } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { isWeatherId, WEATHER_IDS } from '../../src/domain/race/weather.ts'
import { startLocalServer } from '../scene-check/run.mjs'
import { environmentCourse } from './environment-course.mjs'
import { withVisualResources } from './resource-guard.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const PAGE = '/qa/visual/course-renderer.html'
const ENVIRONMENTS = ['grass', 'cityscape', 'desert', 'kids-room']
const LIGHTING = ['day', 'night']
const DATA_URL_PREFIX = 'data:image/png;base64,'
const JSON_INDENT = 2
const OMITTED = [
  'Live rain and falling snow, lightning, camera fog and weather particles.',
  'Dynamic race sun, headlights, light pools, wind, reflections and wet vehicle or road emission overlays.',
  'Cars, moving crowds and zone actors, smoke, tire contact effects, and race HUD.',
  'Separate live road markings and cues such as the start grid, lane stripes, recovery markers and turn signs.',
  'Phaser/WebGL texture filtering, camera perspective, draw batching and device performance.',
]
const HELP = `Usage: node qa/visual/course-renderer.mjs [options]
  --environment grass|cityscape|desert|kids-room|all (default all)
  --lighting day|night|both (default both)
  --weather clear|thunderstorm|snowstorm|all (default all)
  --out DIR    New output directory. Defaults to qa/results/course-renderer/<time>.
  CHROMIUM_PATH  Optional Chromium executable.`

function options() {
  const { values } = parseArgs({ options: {
    environment: { type: 'string', default: 'all' },
    lighting: { type: 'string', default: 'both' },
    weather: { type: 'string', default: 'all' },
    out: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  } })
  if (values.help) return null
  if (values.environment !== 'all' && !ENVIRONMENTS.includes(values.environment)) throw new Error('Unknown environment')
  if (values.lighting !== 'both' && !LIGHTING.includes(values.lighting)) throw new Error('Unknown lighting')
  if (values.weather !== 'all' && !isWeatherId(values.weather)) throw new Error('Unknown weather')
  const time = new Date().toISOString().replace(/[:.]/g, '-')
  return {
    environments: values.environment === 'all' ? ENVIRONMENTS : [values.environment],
    lightings: values.lighting === 'both' ? LIGHTING : [values.lighting],
    weathers: values.weather === 'all' ? WEATHER_IDS : [values.weather],
    out: resolve(values.out ?? join(ROOT, 'qa/results/course-renderer', time)),
  }
}

async function renderVariant(page, candidate, variant, out) {
  const { environment, lighting, weather } = variant
  const { png, ...metadata } = await page.evaluate(
    ({ candidate, lighting, weather }) => window.renderReviewCourse(candidate, lighting, weather),
    { candidate, lighting, weather },
  )
  if (!png.startsWith(DATA_URL_PREFIX)) throw new Error('Failed to encode the course PNG')
  if (metadata.environment !== environment || metadata.lighting !== lighting || metadata.weather !== weather) {
    throw new Error('The renderer returned a different course variant')
  }
  const image = Buffer.from(png.slice(DATA_URL_PREFIX.length), 'base64')
  const file = `${environment}-${lighting}-${weather}.png`
  await writeFile(join(out, file), image, { flag: 'wx' })
  console.log(`${file} (${metadata.renderMs} ms)`)
  return { ...metadata, file, bytes: image.length, sha256: createHash('sha256').update(image).digest('hex') }
}

async function capture(browser, local, candidate, variant, out) {
  // Destroy the renderer context between variants to release its large Canvas and art surfaces.
  const page = await browser.newPage()
  try {
    await page.goto(new URL(PAGE, local.url).href)
    await page.waitForFunction(() => typeof window.renderReviewCourse === 'function')
    return await renderVariant(page, candidate, variant, out)
  } finally {
    await page.close()
  }
}

async function renderEnvironments(local, browser, config, manifest) {
  const modes = config.lightings.flatMap(lighting => config.weathers.map(weather => ({ lighting, weather })))
  for (const environment of config.environments) {
    const { candidate, summary } = await environmentCourse(local.server, environment)
    manifest.courses[environment] = summary
    for (const mode of modes) {
      const result = await capture(browser, local, candidate, { environment, ...mode }, config.out)
      manifest.images.push(result)
    }
  }
}

function imageSlot(images, environment, lighting, weather) {
  const image = images.find(entry => entry.environment === environment && entry.lighting === lighting && entry.weather === weather)
  if (!image) return '<td>Unavailable</td>'
  return `<td><a href="${image.file}"><img loading="lazy" decoding="async" src="${image.file}" alt="${environment}, ${lighting}, ${weather}"></a></td>`
}

function environmentSheet(config, images, environment) {
  const headings = config.weathers.map(weather => `<th scope="col">${weather}</th>`).join('')
  const rows = config.lightings.map(lighting => {
    const cells = config.weathers.map(weather => imageSlot(images, environment, lighting, weather)).join('')
    return `<tr><th scope="row">${lighting}</th>${cells}</tr>`
  }).join('')
  return `<section><h2>${environment}</h2><table><thead><tr><th></th>${headings}</tr></thead><tbody>${rows}</tbody></table></section>`
}

function contactSheet(config, manifest) {
  const sections = config.environments.map(environment => environmentSheet(config, manifest.images, environment)).join('')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Wheeligans course review</title>
<style>
body{font:16px system-ui;margin:24px auto;padding:0 16px;max-width:1480px;background:#151820;color:#e9edf4}
a{color:#afdcff} table{border-spacing:8px 4px;width:100%;table-layout:fixed} th:first-child{width:4em}
img{display:block;width:100%;height:auto;aspect-ratio:1920 / 1513;object-fit:contain;background:#202637} section{margin-block:24px}
</style>
</head>
<body>
<h1>Wheeligans course review</h1>
<p>${manifest.images.length} of ${manifest.expectedImages} static previews captured. <a href="manifest.json">Manifest and preview limits</a></p>
${sections}
</body>
</html>
`
}

async function run(config) {
  await mkdir(dirname(config.out), { recursive: true })
  await mkdir(config.out)
  const expectedImages = config.environments.length * config.lightings.length * config.weathers.length
  const manifest = { type: 'static-production-canvas-course', ok: false, expectedImages, omitted: OMITTED, courses: {}, images: [] }
  let local
  try {
    local = await startLocalServer(ROOT)
    const executablePath = process.env.CHROMIUM_PATH ?? process.env.TRACKFORGE_CHROMIUM_EXECUTABLE
    const browser = await chromium.launch({ executablePath, args: ['--disable-gpu'] })
    try {
      await renderEnvironments(local, browser, config, manifest)
      manifest.browser = browser.version()
    } finally {
      await browser.close()
    }
    if (manifest.images.length !== expectedImages || new Set(manifest.images.map(image => image.sha256)).size !== expectedImages) {
      throw new Error('Expected a distinct PNG for every course variant')
    }
    manifest.ok = true
  } catch (error) {
    manifest.error = error instanceof Error ? error.message : String(error)
    throw error
  } finally {
    await Promise.all([
      local?.server.close(),
      writeFile(join(config.out, 'manifest.json'), `${JSON.stringify(manifest, null, JSON_INDENT)}\n`, { flag: 'wx' }),
      writeFile(join(config.out, 'index.html'), contactSheet(config, manifest), { flag: 'wx' }),
    ])
  }
  console.log(config.out)
}

if (import.meta.main) {
  try {
    const config = options()
    if (config) await withVisualResources(config.out, () => run(config))
    else console.log(HELP)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
