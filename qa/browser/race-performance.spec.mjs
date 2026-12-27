import { selectRaceMode } from './race-choice.mjs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { enterTrackForge } from '../enter-game.mjs'
import { selectRaceLighting } from './race-lighting.mjs'

const trackDirectory = process.env.TRACKFORGE_RACE_PERF_TRACKS
const customTrack = process.env.TRACKFORGE_RACE_PERF_TRACK
const quality = process.env.TRACKFORGE_RACE_PERF_QUALITY
const weatherMode = process.env.TRACKFORGE_RACE_PERF_WEATHER ?? 'clear'
const customLighting = process.env.TRACKFORGE_RACE_PERF_LIGHTING ?? 'day'
if (quality && !['low', 'medium', 'high'].includes(quality)) throw new Error('Invalid graphics quality')
if (!['clear', 'thunderstorm', 'snowstorm', 'both', 'all'].includes(weatherMode)) throw new Error('Invalid weather mode')
if (!['day', 'night'].includes(customLighting)) throw new Error('Invalid lighting mode')
const weathers = weatherMode === 'all' ? ['clear', 'thunderstorm', 'snowstorm'] : weatherMode === 'both' ? ['clear', 'thunderstorm'] : [weatherMode]
const baseScenarios = customTrack ? [{ name: 'custom', filename: customTrack, lighting: customLighting }] : trackDirectory ? [
  { name: 'City Harbor', filename: 'City-Harbor.trackforge.json', lighting: 'day' },
  { name: 'City Harbor', filename: 'City-Harbor.trackforge.json', lighting: 'night' },
  { name: 'Rally', filename: 'Rally.trackforge.json', lighting: 'day' },
  { name: 'Sandy Beach', filename: 'Sandy-Beach.trackforge.json', lighting: 'day' },
] : [{ name: 'Harbor Grid', lighting: 'day' }]

const scenarios = baseScenarios.flatMap(scenario => weathers.map(weather => ({ ...scenario, weather })))

for (const scenario of scenarios) {
  test(`records a four-car benchmark for ${scenario.name} (${scenario.lighting}, ${scenario.weather}, ${quality ?? 'default quality'})`, async ({ page }, testInfo) => {
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    if (quality) await page.addInitScript(value => localStorage.setItem('trackforge-graphics-quality', value), quality)
    await page.setViewportSize({ width: 844, height: 390 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/?racePerf')
    await enterTrackForge(page)
    const report = () => page.evaluate(() => window.__trackForgeRacePerformance.report())
    const openPicker = () => page.getByRole('button', { name: 'Race', exact: true }).click()
    const picker = page.getByRole('dialog', { name: 'Choose a track' })

    let trackName = scenario.name
    if (scenario.filename) {
      test.setTimeout(180_000)
      await openPicker()
      await picker.locator('input[type="file"]').setInputFiles(resolve(trackDirectory ?? '.', scenario.filename))
      const editor = page.locator('[data-screen="editor"]')
      await expect(editor).toBeVisible()
      trackName = await editor.locator('.topbar-title').textContent()
      expect(trackName).toBeTruthy()
      // Older Sandy Beach exports have a recoverable tail after the closed loop.
      const repair = editor.getByRole('button', { name: 'Remove extra road', exact: true })
      if (await repair.isVisible()) {
        await repair.click()
        await expect(repair).toHaveCount(0)
        await editor.getByRole('button', { name: 'Save track', exact: true }).click()
        await expect(editor.getByRole('status')).toHaveText('Track saved.')
      }
      await page.reload()
      await enterTrackForge(page)
    }

    expect((await report()).status).toBe('idle')
    for (const run of scenario.filename ? ['first', 'warm'] : ['first']) {
      if (run === 'warm') {
        await page.locator('[data-action="pause"]').click()
        await page.getByRole('dialog', { name: 'Race paused' })
          .getByRole('button', { name: 'ABANDON RACE', exact: true }).click()
        await expect(page.getByRole('dialog', { name: 'RACE ABANDONED' })).toBeVisible()
        await page.locator('[data-action="result-options"]').click()
        await page.locator('[data-action="change-track"]').click()
        await page.locator('.track-library-modal .modal-close').click()
      }

      await openPicker()
      await picker.getByRole('button', { name: `Race ${trackName}`, exact: true }).click()
      const setup = page.getByRole('dialog', { name: 'Race setup' })
      await selectRaceLighting(page, scenario.lighting)
      await selectRaceMode(page, 'normal')
      const weather = setup.locator('[data-action="weather-toggle"]')
      for (let attempt = 0; attempt < 3 && await weather.getAttribute('data-weather') !== scenario.weather; attempt++) await weather.click()
      await expect(weather).toHaveAttribute('data-weather', scenario.weather)
      if (scenario.filename) {
        const preview = setup.getByRole('button', { name: 'Show live track preview' })
        if (await preview.isVisible()) await preview.click()
        await expect(setup.getByRole('button', { name: /^(Double flyover speed|Pause flyover)$/ })).toBeVisible()
        await page.waitForTimeout(5_000)
      }
      await setup.getByRole('button', { name: 'Start Race', exact: true }).click()
      await expect(page.locator('[data-screen="race"]')).toBeVisible()

      await expect.poll(async () => (await report()).status, { timeout: 25_000 }).toBe('complete')
      const metrics = await report()
      expect(metrics).toMatchObject({
        race: {
          name: trackName,
          vehicleCount: 4,
          setup: { car: 'blue', mode: 'normal', difficulty: 'normal', lighting: scenario.lighting },
        },
      })
      expect(metrics.race.setup.weather ?? 'clear').toBe(scenario.weather)
      expect(metrics.startToCountdownMs).toBeGreaterThanOrEqual(0)
      expect(metrics.sampleCount).toBeGreaterThan(0)
      for (const sample of [metrics.frameIntervalMs, metrics.raceUpdateMs, metrics.simulationMs, metrics.renderSubmissionMs, metrics.cpuFrameMs]) {
        expect(sample.p50).toBeGreaterThanOrEqual(0)
        expect(sample.p95).toBeGreaterThanOrEqual(sample.p50)
        expect(sample.p99).toBeGreaterThanOrEqual(sample.p95)
      }
      await testInfo.attach(scenario.filename ? `race-performance-${scenario.weather}-${run}.json` : `race-performance-${scenario.weather}.json`, {
        body: JSON.stringify(metrics, null, 2),
        contentType: 'application/json',
      })
    }
    expect(errors).toEqual([])
  })
}
