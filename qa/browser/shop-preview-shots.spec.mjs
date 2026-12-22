import { expect, test } from '@playwright/test'
import { enterTrackForge } from '../enter-game.mjs'
import { advanceCountdown } from './advance-countdown.mjs'
import { contact, releaseTouches, touch } from './touch.mjs'

const PORTRAIT = { width: 390, height: 844 }
const NARROW = { width: 320, height: 680 }
const LANDSCAPE = { width: 780, height: 360 }
const MIN_TOUCH_TARGET = 44

const action = (root, name) => root.locator(`[data-action="${name}"]`)

async function openFixtureGarage(page) {
  // Paint inventory is cloud-backed in the full app. Mount the real Garage
  // against a fictional snapshot without signing in or contacting the API.
  await page.route('**/shop-qa-fixture', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><div id="app" data-graphics-quality="high"><div id="ui-root"></div></div>',
  }))
  await page.goto('/shop-qa-fixture')
  await page.evaluate(async () => {
    const [
      { createGarageModal },
      { newQuestLedger },
      { loadVehicleBitmapArt },
      { attachMenuGlass },
    ] = await Promise.all([
      import('/src/ui/modals/garageModal.ts'),
      import('/src/domain/progression/quests.ts'),
      import('/src/presentation/vehicleBitmapArt.ts'),
      import('/src/ui/menu/menuGlass.ts'),
      import('/src/styles/app.css'),
    ])
    await loadVehicleBitmapArt()
    const garage = createGarageModal(undefined, 'blue', {
      close: () => undefined,
      save: () => true,
      shopTestDrive: () => undefined,
    }, {
      initialPaint: { error: null, ledger: {
        ...newQuestLedger(Date.now()),
        paintGarage: {
          blue: { owned: ['turquoise'], equipped: 'factory' },
          red: { owned: ['magenta', 'gold'], equipped: 'gold' },
          green: { owned: ['teal'], equipped: 'teal' },
        },
      } },
    })
    document.querySelector('#ui-root').append(garage)
    attachMenuGlass(document.querySelector('#app'), garage)
  })
  const garage = page.locator('.garage-modal')
  await action(garage, 'garage-paint-tab').tap()
  await action(garage, 'garage-open-shop').tap()
  return garage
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

test('captures factory Metallic and the real mobile test drive', async ({ page }, testInfo) => {
  test.setTimeout(45_000)
  await page.setViewportSize(PORTRAIT)
  await page.addInitScript(() => {
    localStorage.setItem('trackforge-last-car', 'blue')
    localStorage.setItem('trackforge-pedal-mode', 'manual')
    localStorage.setItem('trackforge-graphics-quality', 'high')
  })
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

  await action(shop, 'shop-test-drive').tap()
  const race = page.locator('[data-screen="race"]')
  await expect(race).toBeVisible()
  await expect(page.locator('#game-container canvas')).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__trackForgeQa.snapshot().race?.setup?.shopTrial))
    .toMatchObject({ car: 'blue', paint: 'factory', finish: 'metallic' })
  await advanceCountdown(page)
  await driveWithTouch(page, race)
  await expect(race.getByText('TEST DRIVE', { exact: true })).toBeVisible()
  await capture(page, testInfo, '06-test-drive-390x844')
  await race.getByRole('button', { name: 'Brake', exact: true }).tap()
  await race.getByRole('button', { name: 'Pause race', exact: true }).tap()
  await page.getByRole('dialog', { name: 'Test drive paused' }).getByRole('button', { name: 'RETURN TO GARAGE' }).tap()
  await expect(action(shop, 'shop-preview-metallic')).toHaveAttribute('aria-pressed', 'true')
  await expect(action(shop, 'shop-preview-metallic')).toBeFocused()
})

test('captures earned Neon in the real Garage UI across mobile viewports', async ({ page }, testInfo) => {
  await page.setViewportSize(PORTRAIT)
  const garage = await openFixtureGarage(page)
  const shop = page.getByRole('region', { name: 'Shop try-on' })
  await action(shop, 'shop-preview-neon').tap()
  await action(shop, 'shop-color-gold').tap()
  await expect(shop.locator('[data-action^="shop-color-"]')).toHaveCount(4)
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
})

test('captures two moving Blue cars with distinct streaks and drift smoke', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: PORTRAIT.width, height: 610 })
  await page.route('**/shop-motion-fixture', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
      <body style="margin:0;background:#101822;color:#fafafa;font:14px system-ui">
        <h1 style="padding:15px 0;margin:0;text-align:center;font:italic 800 18px system-ui">DRIFT EFFECTS</h1>
        <div style="display:grid;grid-template-columns:1fr 1fr;text-align:center;padding:10px 0;background:#1b2b3b">
          <span><b style="color:#f3bd59">Gold streaks</b><br>Magenta smoke</span>
          <span><b style="color:#78b2ff">Blue streaks</b><br>Green smoke</span>
        </div>
        <div id="race-fixture"></div>
      </body>`,
  }))
  await page.goto('/shop-motion-fixture')
  await page.evaluate(async () => {
    const { mountShopMotion } = await import('/qa/browser/shop-motion-fixture.mjs')
    window.renderShopMotion = await mountShopMotion()
  })

  const [earlyLeft, earlyRight] = await page.evaluate(() => window.renderShopMotion(24))
  expect(earlyLeft.colors.gold).toBeGreaterThan(10)
  expect(earlyLeft.colors.magenta).toBeGreaterThan(8)
  expect(earlyRight.colors.blue).toBeGreaterThan(10)
  expect(earlyRight.colors.green).toBeGreaterThan(8)
  await capture(page, testInfo, '07-drift-effects-frame-24')

  const [lateLeft, lateRight] = await page.evaluate(() => window.renderShopMotion(36))
  expect(lateLeft.colors.gold).toBeGreaterThan(earlyLeft.colors.gold)
  expect(lateLeft.colors.magenta).toBeGreaterThan(8)
  expect(lateRight.colors.blue).toBeGreaterThan(earlyRight.colors.blue)
  expect(lateRight.colors.green).toBeGreaterThan(8)
  for (const [early, late] of [[earlyLeft, lateLeft], [earlyRight, lateRight]]) {
    expect(late.y).toBeLessThan(early.y)
    expect(late.marks).toBeGreaterThan(early.marks)
    expect(late.puff.emissionId).toBe(early.puff.emissionId)
    expect(late.puff.y).toBeGreaterThan(early.puff.y)
  }
  await capture(page, testInfo, '08-drift-effects-frame-36')
})
