import { expect, test } from '@playwright/test'
import { enterTrackForge } from '../enter-game.mjs'
import { advanceCountdown } from './advance-countdown.mjs'

// Drive through the transition at normal physics speed, without real-time waits.
// Check support on every advanced tick and visibility in actual GPU frames.
async function blueBodyPixels(page, image) {
  return page.evaluate(async (base64) => {
    const bitmap = new Image()
    bitmap.src = `data:image/png;base64,${base64}`
    await bitmap.decode()
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    context.drawImage(bitmap, 0, 0)
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
    let blue = 0
    for (let index = 0; index < pixels.length; index += 4) {
      // The generated blue car has shaded, saturated blue paint rather than
      // a single flat RGB value. The isolated grass/road/bridge fixture has
      // no other saturated blue objects. Retain the same visible-pixel gate.
      const red = pixels[index]
      const green = pixels[index + 1]
      const blueChannel = pixels[index + 2]
      if (blueChannel >= 110 &&
          blueChannel - red >= 65 &&
          blueChannel - green >= 35 &&
          blueChannel >= 1.35 * green &&
          blueChannel >= 1.55 * red) blue++
    }
    return blue
  }, image.toString('base64'))
}

// Real GPU visibility smoke on the reverse entrance; physics and layer
// selection are exercised in both directions by the focused ramp tests.
for (const reversed of [true]) {
  test(`player stays grounded and visible when driving onto a ramp (reverse=${reversed})`, async ({ page }, testInfo) => {
    // The measured ramp journey takes 33.2s; keep its existing total budget.
    test.setTimeout(45_000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript((reverse) => {
      const points = [
        { x: -500, y: 0 }, { x: 0, y: 0, structure: 'overpass' },
        { x: 1600, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 600 },
        { x: 2000, y: 1000 }, { x: 1000, y: 1000 },
        { x: -500, y: 1000 }, { x: -500, y: 0 },
      ].map((point, index) => ({
        ...point, id: `ramp-${index}`, curve: 'corner', surface: 'street',
      }))
      localStorage.setItem('trackforge-library-v2', JSON.stringify([{
        id: 'ramp-pixel-regression', name: 'Ramp visibility regression', version: 8,
        points, recoveryCheckpoints: [0.55], trees: [], terrain: { cellSize: 32, cells: [] },
        start: { ratio: reverse ? 2250 / 7000 : 350 / 7000, reversed: reverse },
        lighting: 'day', createdAt: 1, updatedAt: 1,
      }]))
      localStorage.setItem('trackforge-library-v1-migrated', '1')
      localStorage.setItem('trackforge-last-car', 'blue')
    }, reversed)
    await page.goto('/?qa')
    await enterTrackForge(page)
    await page.getByRole('button', { name: 'Race', exact: true }).click()
    await page.getByRole('button', { name: 'Race Ramp visibility regression', exact: true }).click()
    await page.evaluate(() => {
      window.__rampAirborneFrames = 0
      const monitor = () => {
        const race = window.__trackForgeQa.snapshot().race
        if (race?.phase === 'running' && race.player?.grounded === false) {
          window.__rampAirborneFrames++
        }
        requestAnimationFrame(monitor)
      }
      requestAnimationFrame(monitor)
    })
    await page.getByRole('button', { name: 'Start Race' }).click()
    await expect(page.locator('[data-screen="race"]')).toBeVisible()
    await advanceCountdown(page)
    for (const [stage, threshold] of [
      ['approach', reversed ? 1650 : -50],
      ['deck-entry', reversed ? 1350 : 250],
      ['deck-travel', reversed ? 950 : 650],
    ]) {
      // Run the same normal physics ticks, with no renderer wait between
      // ticks. Unlike frame polling, inspect grounding on every simulation
      // tick. Freeze at the first crossing for the actual GPU screenshot.
      const reached = await page.evaluate(({ threshold, reversed, stage }) => {
        const qa = window.__trackForgeQa
        qa.resumeRace()
        for (let tick = 0; tick <= 20 * 60; tick++) {
          const race = qa.snapshot().race
          if (race?.phase !== 'running' || !race.player) {
            throw new Error(stage + ': race ended before the target')
          }
          if (!race.player.grounded) {
            throw new Error(stage + ': player became airborne at ' + JSON.stringify(race.player))
          }
          if (reversed ? race.player.x < threshold : race.player.x > threshold) {
            qa.pauseRace()
            return race.player.x
          }
          if (tick < 20 * 60) qa.advanceRace(1 / 60)
        }
        throw new Error(stage + ': target not reached in 20 simulated seconds')
      }, { threshold, reversed, stage })
      expect(reversed ? reached < threshold : reached > threshold).toBe(true)
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const before = await page.evaluate(() => window.__trackForgeQa.snapshot().race)
      expect(before.player.grounded).toBe(true)
      const image = await page.locator('#game-container canvas').screenshot({ scale: 'css' })
      await testInfo.attach(`${stage}.png`, { body: image, contentType: 'image/png' })
      const after = await page.evaluate(() => window.__trackForgeQa.snapshot().race)
      expect(after.player.x).toBeCloseTo(before.player.x, 5)
      expect(await blueBodyPixels(page, image), `${stage}: visible blue body at ${JSON.stringify(before.player)}`)
        .toBeGreaterThan(100)
    }
    await page.evaluate(() => window.__trackForgeQa.resumeRace())
    expect(await page.evaluate(() => window.__rampAirborneFrames)).toBe(0)
    expect(errors).toEqual([])
  })
}
