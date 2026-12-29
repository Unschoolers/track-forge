import { expect } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { enterTrackForge } from '../enter-game.mjs'
import { selectRaceMode } from '../browser/race-choice.mjs'
import { selectRaceLighting } from '../browser/race-lighting.mjs'
import { selectRaceWeather } from '../browser/race-weather.mjs'
import { DEFAULT_WEATHER } from '../../src/domain/race/weather.ts'
import { captureWebGl } from './webgl.mjs'

const TIMEOUT_MS = 30_000
const PERFORMANCE_TIMEOUT_MS = 25_000
const SEED = 0x6ba344
const DEFAULT_QUALITY = 'medium'
const GRID_CAR_COUNT = 4
const ACTIVE_COUNTDOWN = '.race-countdown[data-signal="red"].visible'
const EDITOR = '[data-screen="editor"]'
const RACE = '[data-screen="race"]'

async function configure(context, url) {
  const origin = new URL(url).origin
  await context.route('**/*', route => {
    const requestUrl = new URL(route.request().url())
    const external = ['http:', 'https:'].includes(requestUrl.protocol) && requestUrl.origin !== origin
    return external ? route.abort('blockedbyclient') : route.continue()
  })
  await context.addInitScript(({ seed, quality }) => {
    const multiplier = 1_664_525
    const increment = 1_013_904_223
    const uint32Range = 0x1_0000_0000
    let state = seed
    Math.random = () => {
      state = (Math.imul(state, multiplier) + increment) >>> 0
      return state / uint32Range
    }
    document.addEventListener('click', event => {
      if (event.target?.closest?.('[data-action="setup-start"]')) state = seed
    }, true)
    localStorage.setItem('trackforge-graphics-quality', quality)
    localStorage.setItem('trackforge-last-car', 'blue')
    localStorage.setItem('trackforge-difficulty', 'normal')
    localStorage.setItem('trackforge-pedal-mode', 'manual')
    localStorage.setItem('trackforge-dynamic-zoom', '0')
    localStorage.setItem('trackforge-comfort-camera', '0')
    localStorage.setItem('trackforge-race-laps', '1')
  }, { seed: SEED, quality: DEFAULT_QUALITY })
}

async function withLighting(page, content, lighting) {
  return page.evaluate(async ({ source, lighting }) => {
    const { parseSharedTrackImport } = await import('/src/application/library/trackImport.ts')
    const result = await parseSharedTrackImport(source)
    if (!result.ok) throw new Error(result.message)
    const { serializeTrack } = await import('/src/infrastructure/export/trackExport.ts')
    // Use the verified course artwork and geometry without entering a signed challenge.
    return serializeTrack({ ...result.track, lighting }).content
  }, { source: content, lighting })
}

async function openTrack(page, content, lighting) {
  await enterTrackForge(page)
  await page.waitForFunction(() => Boolean(window.__trackForgeQa), undefined, { timeout: TIMEOUT_MS })
  const buffer = Buffer.from(await withLighting(page, content, lighting))
  await page.getByRole('button', { name: 'Race', exact: true }).click()
  await page.getByRole('dialog', { name: 'Choose a track' }).locator('input[type="file"]').setInputFiles({
    name: 'scene-check.trackforge', mimeType: 'application/json', buffer,
  })
  const editor = page.locator(EDITOR)
  await expect(editor).toBeVisible({ timeout: TIMEOUT_MS })
  await page.waitForFunction(() => Boolean(window.__trackForgeQa.snapshot().camera))
  const title = editor.locator('.topbar-title')
  const name = await title.textContent()
  if (!name?.trim()) throw new Error('No title for the imported track')
  await editor.getByRole('button', { name: 'Save as new track', exact: true }).click()
  const saveAs = page.getByRole('dialog', { name: 'Save track as', exact: true })
  const editableName = await saveAs.getByRole('textbox', { name: 'TRACK NAME', exact: true }).inputValue()
  await saveAs.getByRole('button', { name: 'SAVE', exact: true }).click()
  await expect(title).toHaveText(editableName, { timeout: TIMEOUT_MS })
  await expect(editor.getByRole('button', { name: 'Save track', exact: true })).toBeVisible()
  return { name: name.trim(), editableName }
}

function nextPaint(page) {
  return page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}

// Use the existing renderer's visible-only warmup in this temporary page.
// Slow software rendering can consume the editor's entire upload budget.
// Observe the actual viewport after Fit, then restore the method before racing.
async function prepareEditorArtwork(page) {
  return page.evaluate(async timeout => {
    const { EditorTerrainPresentation } = await import('/src/phaser/rendering/editorTerrainPresentation.ts')
    const original = EditorTerrainPresentation.prototype.renderBitmap
    let bitmap
    EditorTerrainPresentation.prototype.renderBitmap = function (view) {
      original.call(this, view)
      bitmap = this.bitmap
    }
    const deadline = performance.now() + timeout
    const stride = 3 // requested, resident and cached counts per layer
    try {
      do {
        await new Promise(resolve => requestAnimationFrame(resolve))
        if (!bitmap) continue
        bitmap.warmVisible()
        const coverage = bitmap.coverage()
        if (coverage.every((wanted, i) => i % stride !== 0 || wanted === coverage[i + 1])) {
          return coverage.filter((_, i) => i % stride === 0)
        }
      } while (performance.now() < deadline)
      throw new Error('Visible editor tiles did not finish uploading')
    } finally {
      EditorTerrainPresentation.prototype.renderBitmap = original
    }
  }, TIMEOUT_MS)
}

async function editorShot(page, output, report) {
  const drawer = page.locator(`${EDITOR} .editor-view-drawer`)
  await drawer.locator('summary').click()
  await drawer.locator('[data-action="fit-track"]').click()
  if (await drawer.getAttribute('open') !== null) await drawer.locator('summary').click()
  report.editorVisibleTilesByLayer = await prepareEditorArtwork(page)
  await nextPaint(page)
  const camera = await page.evaluate(() => window.__trackForgeQa.snapshot().camera)
  const screenshot = await page.screenshot({ animations: 'disabled', caret: 'hide' })
  const after = await page.evaluate(() => window.__trackForgeQa.snapshot().camera)
  if (!camera || !isDeepStrictEqual(camera, after)) throw new Error('The editor camera changed during capture')
  const file = 'editor.png'
  await writeFile(join(output, file), screenshot)
  return { file, camera, visibleTilesReady: true }
}

async function startRace(page, options, track) {
  const button = page.locator(`${EDITOR} [data-action="editor-race"]`)
  await button.click()
  const picker = page.getByRole('dialog', { name: 'Choose a track' })
  const raceButton = picker.getByRole('button', { name: `Race ${track}`, exact: true })
  await expect(raceButton).toBeVisible({ timeout: TIMEOUT_MS })
  if (await raceButton.isDisabled()) {
    const reason = await raceButton.locator('.track-card-unavailable').textContent()
    throw new Error(`Course "${track}" is not race-ready: ${reason}`)
  }
  await raceButton.click()
  const setup = page.getByRole('dialog', { name: 'Race setup' })
  await expect(setup).toBeVisible({ timeout: TIMEOUT_MS })
  await selectRaceLighting(page, options.lighting)
  await selectRaceMode(page, 'normal')
  if (options.weather) await selectRaceWeather(setup, options.weather)
  await setup.getByRole('button', { name: 'Start Race', exact: true }).click()
  await expect(page.locator(RACE)).toBeVisible({ timeout: TIMEOUT_MS })
}

async function raceShot(page, options, track) {
  await startRace(page, options, track)
  const start = await page.waitForFunction(({ selector, freeze }) => {
    const qa = window.__trackForgeQa
    const race = qa.snapshot().race
    if (race?.phase !== 'countdown' || !race.player || !document.querySelector(selector)) return false
    if (freeze) qa.pauseRace()
    const { x, y, angle } = race.player
    return {
      phase: race.phase, elapsed: race.elapsed, grid: race.setup.gridPositions, playerStart: { x, y, angle },
      lighting: race.setup.lighting, weather: race.setup.weather,
      mode: race.setup.mode, laps: race.setup.laps, cars: race.vehicleCount,
    }
  }, { selector: ACTIVE_COUNTDOWN, freeze: !options.measure }, { timeout: TIMEOUT_MS })
  const { lighting, weather, ...position } = await start.jsonValue()
  await start.dispose()
  if (lighting !== options.lighting) throw new Error('Race started with the wrong lighting')
  if ((weather ?? DEFAULT_WEATHER) !== (options.weather ?? DEFAULT_WEATHER)) throw new Error('Race started with the wrong weather')
  if (position.mode !== 'normal' || position.laps !== 1 || position.cars !== GRID_CAR_COUNT) {
    throw new Error('Expected a one-lap, four-car normal race')
  }
  await nextPaint(page)
  const screenshot = await page.screenshot({ animations: 'disabled', caret: 'hide' })
  // The timed run stays live. Never persist a frame if the starting cue expired while Chromium took the screenshot.
  const after = await page.evaluate(selector => {
    const race = window.__trackForgeQa.snapshot().race
    if (race?.phase !== 'countdown' || !race.player || !document.querySelector(selector)) return null
    const { x, y, angle } = race.player
    return { elapsed: race.elapsed, playerStart: { x, y, angle } }
  }, ACTIVE_COUNTDOWN)
  const { elapsed, playerStart } = position
  if (!isDeepStrictEqual({ elapsed, playerStart }, after)) throw new Error('The starting grid changed during capture')
  const file = 'race.png'
  await writeFile(join(options.output, file), screenshot)
  return { file, ...position }
}

async function raceStatistics(page) {
  await page.waitForFunction(() => {
    const status = window.__trackForgeRacePerformance.report().status
    return status === 'complete' || status === 'interrupted'
  }, undefined, { timeout: PERFORMANCE_TIMEOUT_MS, polling: 100 })
  const performance = await page.evaluate(() => window.__trackForgeRacePerformance.report())
  if (performance.status !== 'complete') throw new Error('Race performance recording was interrupted')
  return { performance, webgl: await captureWebGl(page) }
}

export function scenarioFor(track, trackFingerprint, options) {
  return {
    track, trackFingerprint, lighting: options.lighting, viewport: options.viewport, deviceScaleFactor: 1,
    graphicsQuality: DEFAULT_QUALITY, seed: SEED, weather: options.weather ?? DEFAULT_WEATHER,
    pedalMode: 'manual', dynamicZoom: false, comfortCamera: false,
  }
}

export async function captureScene(browser, options, content, report) {
  const context = await browser.newContext({
    viewport: options.viewport, deviceScaleFactor: 1, isMobile: true, hasTouch: true, serviceWorkers: 'block',
  })
  try {
    await configure(context, options.url)
    const page = await context.newPage()
    page.setDefaultTimeout(TIMEOUT_MS)
    page.on('pageerror', error => report.errors.push(error.message))
    page.on('console', message => {
      if (message.type() === 'error' && /shader|webgl|GL_INVALID/i.test(message.text())) report.errors.push(message.text())
    })
    const url = new URL(options.url)
    url.searchParams.set('qa', '')
    if (options.measure) url.searchParams.set('racePerf', '')
    await page.goto(url.href)
    const { name, editableName } = await openTrack(page, content, options.lighting)
    report.scenario.track = name
    if (options.view !== 'race') report.captures.editor = await editorShot(page, options.output, report)
    if (options.view !== 'editor') report.captures.race = await raceShot(page, options, editableName)
    if (options.measure) report.statistics = await raceStatistics(page)
    if (report.errors.length) throw new Error('The game reported browser errors')
  } finally {
    await context.close()
  }
}
