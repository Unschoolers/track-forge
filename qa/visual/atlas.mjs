import { visualCacheDirectory, withVisualResources } from './resource-guard.mjs'
import { chromium } from '@playwright/test'
import { access, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createServer } from 'vite'

const ROOT = new URL('../../', import.meta.url)
const PAGE = fileURLToPath(new URL('./atlas.html', import.meta.url)).slice(fileURLToPath(ROOT).length).replaceAll('\\', '/')
const VIEWPORT = { width: 1840, height: 880 }
const EXPECTED_POSES = 4
const PNG_IHDR = { widthOffset: 16, heightOffset: 20 }
const JSON_INDENT_SPACES = 2
const USAGE = 'Usage: node qa/visual/atlas.mjs [--environment ID] [--out <folder>]\nOptional: CHROMIUM_PATH or TRACKFORGE_CHROMIUM_EXECUTABLE sets the browser executable.'

function frameIssues(frame, strip, pose) {
  const issues = []
  if (!frame.visiblePixels) issues.push(`${pose} is empty`)
  else if (strip.opaque) {
    if (frame.opaquePixels !== frame.source.width * frame.source.height) issues.push(`${pose} contains transparent pixels`)
  } else if (frame.edgeInset < 1) issues.push(`${pose} touches the source frame edge`)
  const minimum = strip.minimumSolidWorldArea
  if (minimum !== undefined && frame.solidWorldArea < minimum) {
    issues.push(`${pose} covers ${Math.round(frame.solidWorldArea)} square world units of solid artwork, below the minimum of ${minimum}`)
  }
  return issues
}

function stripIssues(strip, label) {
  const issues = []
  for (const [index, frame] of strip.frames.entries()) {
    issues.push(...frameIssues(frame, strip, `${label}, pose ${index + 1}`))
  }
  if (strip.frames.length === 0) issues.push(`${label} has no frames`)
  if (strip.repeats === undefined) return issues
  if (strip.frames.length !== EXPECTED_POSES || !strip.repeats) issues.push(`${label} did not loop after four poses`)
  if (new Set(strip.frames.map(frame => frame.pixelHash)).size !== EXPECTED_POSES) issues.push(`${label} does not have four distinct poses`)
  return issues
}

function lightingIssues(row) {
  const [day, night] = row.lighting.map(({ strips }) => strips.flatMap(strip => strip.frames))
  if (!day || !night || day.length !== night.length) return [`${row.label} has mismatched day and night frames`]
  if (row.distinct) {
    for (const { mode, strips } of row.lighting) {
      const hashes = new Set(strips.map(strip => strip.frames[0]?.pixelHash))
      if (hashes.size !== strips.length) return [`${row.label} / ${mode} has duplicate variants`]
    }
  }
  if (day.some((frame, index) => frame.pixelHash === night[index].pixelHash)) {
    return [`${row.label} has identical day and night artwork`]
  }
  return []
}

export function atlasIssues(report) {
  const rows = report.sections.flatMap(section => section.rows)
  const issues = []
  for (const row of rows) {
    issues.push(...lightingIssues(row))
    for (const { mode, strips } of row.lighting) {
      if (strips.length === 0) issues.push(`${row.label} / ${mode} has no artwork`)
      for (const strip of strips) issues.push(...stripIssues(strip, `${row.label} / ${mode} / ${strip.label}`))
    }
  }
  if (rows.length === 0) issues.push('The atlas has no rows')
  if (!report.scaleReference.visiblePixels) issues.push('The scale car is empty')
  return issues
}

async function checkDestination(path) {
  try {
    await access(path)
  } catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }
  throw new Error(`Artifact already exists: ${path}`)
}

async function capture(page, origin, environment) {
  const url = new URL(PAGE, origin)
  if (environment !== undefined) url.searchParams.set('environment', environment)
  await page.goto(url.href)
  const output = page.locator('#atlas-report[data-state]')
  await output.waitFor({ state: 'attached' })
  const report = JSON.parse(await output.textContent())
  if (report.error) throw new Error(report.error)
  if (report.environment !== environment) throw new Error('The atlas returned the wrong environment')
  const screenshotStarted = performance.now()
  const png = await page.screenshot({ fullPage: true, animations: 'disabled' })
  const screenshotMs = Math.round(performance.now() - screenshotStarted)
  const issues = atlasIssues(report)
  return { report, png, issues, screenshotMs }
}

export async function writeAtlas(origin, output, environment) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? process.env.TRACKFORGE_CHROMIUM_EXECUTABLE })
  try {
    return await writeAtlasInBrowser(browser, origin, output, environment)
  } finally {
    await browser.close()
  }
}

export async function writeAtlasInBrowser(browser, origin, output, environment) {
  const pngPath = resolve(output, 'atlas.png')
  const jsonPath = resolve(output, 'atlas.json')
  await Promise.all([checkDestination(pngPath), checkDestination(jsonPath)])
  const started = performance.now()
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 })
  try {
    const { report, png, issues, screenshotMs } = await capture(page, origin, environment)
    const metrics = {
      ...report.metrics, screenshotMs, totalMs: Math.round(performance.now() - started),
      pngWidth: png.readUInt32BE(PNG_IHDR.widthOffset), pngHeight: png.readUInt32BE(PNG_IHDR.heightOffset), pngBytes: png.length,
    }
    const result = { ...report, metrics, browser: browser.version(), issues, ok: issues.length === 0 }
    await mkdir(output, { recursive: true })
    await writeFile(pngPath, png, { flag: 'wx' })
    await writeFile(jsonPath, `${JSON.stringify(result, null, JSON_INDENT_SPACES)}\n`, { flag: 'wx' })
    console.log(`${pngPath}\n${jsonPath}\n${metrics.totalMs} ms`)
    if (issues.length) throw new Error(issues.join('\n'))
    return result
  } finally {
    // Release the full-resolution canvas sheet before starting any WebGL scenes.
    await page.close()
  }
}

async function run(output, environment) {
  const server = await createServer({
    root: fileURLToPath(ROOT), cacheDir: visualCacheDirectory(fileURLToPath(ROOT)), publicDir: false, logLevel: 'warn', appType: 'mpa',
    server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  try {
    await server.listen()
    const origin = server.resolvedUrls?.local[0]
    if (!origin) throw new Error('The visual atlas server did not start')
    await writeAtlas(origin, output, environment)
  } finally {
    await server.close()
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { out: { type: 'string' }, environment: { type: 'string' }, help: { type: 'boolean', short: 'h' } } })
  if (values.help) console.log(USAGE)
  else {
    try {
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
      const output = resolve(values.out ?? fileURLToPath(new URL(`qa/results/atlas/${timestamp}`, ROOT)))
      await withVisualResources(output, () => run(output, values.environment))
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    }
  }
}
