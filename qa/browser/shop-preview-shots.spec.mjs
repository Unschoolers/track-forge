import { expect, test } from '@playwright/test'
import { enterTrackForge } from '../enter-game.mjs'
import { advanceCountdown } from './advance-countdown.mjs'
import { contact, releaseTouches, touch } from './touch.mjs'

const PORTRAIT = { width: 390, height: 844 }
const NARROW = { width: 320, height: 680 }
const LANDSCAPE = { width: 780, height: 360 }
const MIN_TOUCH_TARGET = 44

const action = (root, name) => root.locator(`[data-action="${name}"]`)

async function seedGarage(page) {
  // Use the real browser repository over a local origin and an empty synthetic page.
  await page.route('**/shop-qa-fixture', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Garage QA</title>' }))
  await page.goto('/shop-qa-fixture')
  await page.evaluate(async () => {
    const [
      { BrowserStorage },
      { BrowserQuestRepository },
      { STORAGE_KEYS },
      { newQuestLedger },
    ] = await Promise.all([
      import('/src/infrastructure/storage/browserStorage.ts'),
      import('/src/infrastructure/storage/questRepository.ts'),
      import('/src/infrastructure/storage/storageKeys.ts'),
      import('/src/domain/progression/quests.ts'),
    ])
    const storage = new BrowserStorage()
    const saved = new BrowserQuestRepository(storage).save({
      ...newQuestLedger(Date.now()),
      paintGarage: {
        blue: { owned: ['turquoise'], equipped: 'factory' },
        red: { owned: ['magenta', 'gold'], equipped: 'gold' },
        green: { owned: ['teal'], equipped: 'teal' },
      },
    })
    if (!saved || !storage.set(STORAGE_KEYS.car, 'blue') ||
      !storage.set(STORAGE_KEYS.pedalMode, 'manual') ||
      !storage.set(STORAGE_KEYS.graphicsQuality, 'high')) throw new Error('Could not seed the Garage QA profile')
  })
}

async function capture(page, testInfo, name) {
  const path = testInfo.outputPath(`${name}.png`)
  await page.screenshot({ path, animations: 'disabled' })
  await testInfo.attach(name, { path, contentType: 'image/png' })
}

async function checkTouchTargets(shop, viewport) {
  for (const name of ['shop-preview-metallic', 'shop-preview-neon', 'shop-color-gold', 'shop-preview-back', 'shop-test-drive']) {
    const button = action(shop, name)
    await button.scrollIntoViewIfNeeded()
    const bounds = await button.boundingBox()
    expect(bounds, name).not.toBeNull()
    expect(bounds.width, name).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET)
    expect(bounds.height, name).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET)
    expect(bounds.x, name).toBeGreaterThanOrEqual(0)
    expect(bounds.x + bounds.width, name).toBeLessThanOrEqual(viewport.width + 0.5)
    expect(await button.evaluate(el => {
      const { x, y, width, height } = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(x + width / 2, y + height / 2))
    }), name).toBe(true)
  }
}

async function driveWithTouch(page, race) {
  const throttle = await action(race, 'throttle').boundingBox()
  expect(throttle).not.toBeNull()
  const cdp = await page.context().newCDPSession(page)
  try {
    await touch(cdp, 'touchStart', [contact(1, throttle.x + throttle.width / 2, throttle.y + throttle.height / 2)])
    await expect.poll(() => page.evaluate(() => window.__trackForgeQa.snapshot().race?.player?.speed ?? 0)).toBeGreaterThan(1)
  } finally {
    await releaseTouches(cdp)
    await cdp.detach()
  }
}

test('captures the Garage try-on and a solo test drive on mobile Chromium', async ({ page }, testInfo) => {
  test.setTimeout(45_000)
  await page.setViewportSize(PORTRAIT)
  await seedGarage(page)
  await page.goto('/?qa')
  await enterTrackForge(page)
  await page.getByRole('button', { name: 'Garage', exact: true }).tap()
  const garage = page.locator('.garage-modal')
  await action(garage, 'garage-paint-tab').tap()
  await expect(garage.locator('.garage-car-art')).toBeVisible()
  await capture(page, testInfo, '01-garage-appearance-390x844')

  await action(garage, 'garage-open-shop').tap()
  const shop = page.getByRole('region', { name: 'Shop try-on' })
  await expect(action(shop, 'shop-preview-metallic')).toHaveAttribute('aria-pressed', 'true')
  await expect(garage.locator('canvas.garage-car-art')).toBeVisible()
  await capture(page, testInfo, '02-metallic-390x844')

  await action(shop, 'shop-preview-neon').tap()
  await action(shop, 'shop-color-gold').tap()
  await expect(action(shop, 'shop-preview-metallic')).toHaveAttribute('aria-pressed', 'false')
  await expect(action(shop, 'shop-color-gold')).toHaveAttribute('aria-pressed', 'true')
  await capture(page, testInfo, '03-neon-390x844')

  await page.setViewportSize(NARROW)
  await checkTouchTargets(shop, NARROW)
  await capture(page, testInfo, '04-neon-320x680')
  await action(shop, 'shop-preview-back').tap()
  await expect(action(garage, 'garage-open-shop')).toBeFocused()
  await action(garage, 'garage-open-shop').tap()
  await action(shop, 'shop-preview-neon').tap()
  await action(shop, 'shop-color-gold').tap()

  await page.setViewportSize(LANDSCAPE)
  await checkTouchTargets(shop, LANDSCAPE)
  await capture(page, testInfo, '05-neon-780x360')

  await page.setViewportSize(PORTRAIT)
  await action(shop, 'shop-test-drive').tap()
  const race = page.locator('[data-screen="race"]')
  await expect(race).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__trackForgeQa.snapshot().race?.setup?.shopTrial))
    .toMatchObject({ car: 'blue', paint: 'factory', finish: 'matte', neon: 'gold' })
  await advanceCountdown(page)
  await driveWithTouch(page, race)
  await expect(race.getByText('TEST DRIVE', { exact: true })).toBeVisible()
  await capture(page, testInfo, '06-test-drive-390x844')
  await race.getByRole('button', { name: 'Brake', exact: true }).tap()
  await race.getByRole('button', { name: 'Pause race', exact: true }).tap()
  await page.getByRole('dialog', { name: 'Test drive paused' }).getByRole('button', { name: 'RETURN TO GARAGE' }).tap()
  await expect(action(shop, 'shop-color-gold')).toHaveAttribute('aria-pressed', 'true')
  await expect(action(shop, 'shop-preview-neon')).toBeFocused()
})
