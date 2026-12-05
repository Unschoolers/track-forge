import { expect, test } from '@playwright/test'
import { enterTrackForge } from '../enter-game.mjs'
import { selectRaceLighting } from './race-lighting.mjs'

test('High storm renders in a real night race and retains weather on replay', async ({ page }, testInfo) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && /shader|webgl|GL_INVALID/i.test(message.text())) errors.push(message.text())
  })
  await page.addInitScript(() => localStorage.setItem('trackforge-graphics-quality', 'high'))
  await page.setViewportSize({ width: 844, height: 390 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/?qa')
  await enterTrackForge(page)
  await page.getByRole('button', { name: 'Race', exact: true }).click()
  await page.getByRole('button', { name: 'Race Harbor Grid', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Race setup' })
  await selectRaceLighting(page, 'night')
  const weather = setup.locator('[data-action="weather-toggle"]')
  await weather.click()
  await expect(weather).toHaveAttribute('data-weather', 'thunderstorm')
  await setup.getByRole('button', { name: 'Start Race', exact: true }).click()
  await expect(page.locator('[data-screen="race"]')).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__trackForgeQa.snapshot().race?.setup)).toMatchObject({ lighting: 'night', weather: 'thunderstorm' })
  await expect.poll(() => page.evaluate(() => window.__trackForgeQa.snapshot().race?.state?.elapsed ?? 0), { timeout: 20_000 }).toBeGreaterThan(1)
  await testInfo.attach('high-night-storm', { body: await page.screenshot(), contentType: 'image/png' })
  await page.locator('[data-action="pause"]').click()
  await page.getByRole('button', { name: 'QUIT TO HOME', exact: true }).click()
  await page.getByRole('button', { name: /RACE AGAIN.*Harbor Grid/i }).click()
  await expect.poll(() => page.evaluate(() => window.__trackForgeQa.snapshot().race?.setup)).toMatchObject({ weather: 'thunderstorm' })
  expect(errors).toEqual([])
})
