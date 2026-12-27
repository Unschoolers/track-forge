import { expect, test } from '@playwright/test'
import { enterTrackForge } from '../enter-game.mjs'
import { advanceCountdown } from './advance-countdown.mjs'
import { selectRaceLighting } from './race-lighting.mjs'

// This is a functional GPU-path smoke test, not a device throughput benchmark.
// Keep High effects but do not multiply software-rasterized pixels by mobile DPR².
test.use({ deviceScaleFactor: 1 })

test('High storm renders in a real night race and saves the selected conditions', async ({ page }, testInfo) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && /shader|webgl|GL_INVALID/i.test(message.text())) errors.push(message.text())
  })
  await page.addInitScript(() => localStorage.setItem('trackforge-graphics-quality', 'high'))
  await page.setViewportSize({ width: 844, height: 390 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/?qa')
  expect(await page.evaluate(() => window.devicePixelRatio)).toBe(1)
  await test.step('Native material orientation, alpha and random stream', async () => {
    const pixels = await page.evaluate(async () => {
      const { verifyStormRendering } = await import('/qa/browser/weather-render-fixture.mjs')
      return verifyStormRendering()
    })
    // A red brake light at world y=40 must not reflect at y=160.
    expect(pixels.near[0] - pixels.near[1]).toBeGreaterThan(45)
    expect(pixels.near[0] - pixels.mirrored[0]).toBeGreaterThan(45)
    // The day reflection must show authored green scenery at its actual world location.
    expect(pixels.scenery[1] - pixels.scenery[0]).toBeGreaterThan(40)
    expect(pixels.scenery[1] - pixels.sceneryMirror[1]).toBeGreaterThan(40)
    for (const [index, color] of pixels.lampLit.lights.entries()) {
      expect(color[0] - pixels.lampUnlit.lights[index][0]).toBeGreaterThan(5)
    }
    expect(pixels.lampLit.mirror).toEqual(pixels.lampUnlit.mirror)
    expect(pixels.lampLit.gap.slice(0, 3)).toEqual([0, 0, 0])
    expect(pixels.lampMoved).toEqual(pixels.lampLit)
    expect(pixels.maskGap.slice(0, 3)).toEqual([0, 0, 0])
    expect(Math.max(...pixels.maskRoad.slice(0, 3))).toBeGreaterThan(0)
    expect(pixels.randomCalls, pixels.randomStack ?? 'Precipitation and wheel spray must not consume the global RNG').toBe(0)
    expect(pixels.snowTrailFresh[2]).toBeGreaterThan(20)
    expect(pixels.snowTrailFaded[2]).toBeGreaterThan(0)
    expect(pixels.snowTrailFaded[2]).toBeLessThan(pixels.snowTrailFresh[2])
    expect(pixels.snowTrailCleared.slice(0, 3)).toEqual([0, 0, 0])
    expect(pixels.snowyPixels).toBeGreaterThan(0)
    expect(pixels.transparentPixels).toBe(128 * 128 - 64 * 64)
    expect(pixels.propSnow).toBeGreaterThan(128 * 128 * .10)
    expect(pixels.propTransparent).toBe(256 * 256 - 128 * 128)
    expect(pixels.groundSnow).toBeGreaterThan(256 * 256 * .90)
    expect(pixels.actualGroundSnow).toBeGreaterThan(256 * 256 * .90)
    expect(pixels.snowEdgesMatch).toBe(true)
    // The real atlas must contribute visible coverage beyond the uniform undercoat.
    expect(pixels.texturedGroundPixels).toBeGreaterThan(256 * 256 * .02)
    expect(pixels.wetPixel).not.toEqual([40, 72, 48, 255])
    expect(pixels.wetPixel[3]).toBe(255)
    expect(pixels.wetOutside).toEqual([0, 0, 0, 0])
  })
  await enterTrackForge(page)
  await page.getByRole('button', { name: 'Race', exact: true }).click()
  await page.getByRole('button', { name: 'Race Harbor Grid', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Race setup' })
  await setup.locator('[data-car="red"]').click()
  await selectRaceLighting(page, 'night')
  const weather = setup.locator('[data-action="weather-toggle"]')
  await weather.click()
  await expect(weather).toHaveAttribute('data-weather', 'thunderstorm')
  await setup.getByRole('button', { name: 'Start Race', exact: true }).click()
  await expect(page.locator('[data-screen="race"]')).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__trackForgeQa.snapshot().race?.setup)).toMatchObject({ car: 'red', lighting: 'night', weather: 'thunderstorm' })
  const original = await page.evaluate(() => window.__trackForgeQa.snapshot().race.setup)
  const startElapsed = await advanceCountdown(page)
  // Keep live storm frames after GO; only the countdown is accelerated.
  await expect.poll(async () => {
    expect(errors, 'Renderer errors before the race can advance').toEqual([])
    return page.evaluate(() => window.__trackForgeQa.snapshot().race?.elapsed ?? 0)
  }, { timeout: 20_000 }).toBeGreaterThan(Math.max(1, startElapsed + 0.5))
  await testInfo.attach('high-night-storm', { body: await page.screenshot(), contentType: 'image/png' })
  // Check the real browser write. The DomUiHost component test reopens it
  // through a fresh controller and checks the rematch grid without a second boot.
  const saved = await page.evaluate(async () => {
    const { BrowserLastRaceRepository } = await import('/src/infrastructure/storage/lastRaceRepository.ts')
    const { BrowserStorage } = await import('/src/infrastructure/storage/browserStorage.ts')
    return new BrowserLastRaceRepository(new BrowserStorage()).load()
  })
  expect(saved).toMatchObject({
    trackId: 'official-harbor-grid',
    setup: {
      car: original.car, lighting: original.lighting, weather: original.weather,
      difficulty: original.difficulty, laps: original.laps, mode: original.mode,
    },
  })
  expect(errors).toEqual([])
})
