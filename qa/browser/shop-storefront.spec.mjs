import { expect, test } from '@playwright/test'

const VIEWPORT = { width: 390, height: 844 }
const FIXTURE = '/shop-storefront-qa'
const action = (page, name) => page.locator(`[data-action="${name}"]`)

async function mountStorefront(page, baseURL, allColors = false) {
  const unexpected = []
  const { origin } = new URL(baseURL)
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin || url.pathname.startsWith('/api/')) {
      unexpected.push(url.origin + url.pathname)
      return route.abort()
    }
    if (url.pathname === FIXTURE) return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><div id="app" data-graphics-quality="high"><div id="ui-root"></div></div>',
    })
    return route.continue()
  })
  await page.goto(FIXTURE)
  await page.evaluate(async fullPalette => {
    const [
      { createShopModal },
      { newQuestLedger },
      { createPaintInventory, paintTotal, PAINT_COLORS },
      { DEFAULT_SHOP_CONFIG },
      { loadVehicleBitmapArt },
      { attachMenuGlass },
    ] = await Promise.all([
      import('/src/ui/modals/shopModal.ts'),
      import('/src/domain/progression/quests.ts'),
      import('/src/domain/progression/carPaint.ts'),
      import('/src/domain/progression/shopOffers.ts'),
      import('/src/presentation/vehicleBitmapArt.ts'),
      import('/src/ui/menu/menuGlass.ts'),
      import('/src/styles/app.css'),
    ])
    await loadVehicleBitmapArt()
    const now = 1_000
    const inventory = { ...createPaintInventory(), gold: 6, silver: 8, yellow: 30 }
    const config = { ...DEFAULT_SHOP_CONFIG, listings: DEFAULT_SHOP_CONFIG.listings.map(listing =>
      listing.car === 'blue' && listing.item === 'metallic' ? { ...listing, featured: true } : listing) }
    const shop = createShopModal({
      car: 'blue', now, revision: 4, config,
      accountScope: 'fictional-shop-fixture',
      ledger: { ...newQuestLedger(now), inventory, balance: paintTotal(inventory), paintGarage: {
        blue: { owned: fullPalette ? Object.keys(PAINT_COLORS) : ['silver'], equipped: 'factory' },
        red: { owned: ['gold'], equipped: 'gold' },
      } },
      wallet: { coins: 153, owned: [], equipped: {} },
    }, {
      close: () => undefined,
      submit: () => { throw new Error('The screenshot fixture must never submit an order.') },
      testDrive: () => undefined,
    })
    document.querySelector('#ui-root').append(shop)
    attachMenuGlass(document.querySelector('#app'), shop)
  }, allColors)
  return unexpected
}

async function capture(page, testInfo, name) {
  const headerFits = await page.locator('.shop-wallet').evaluate(wallet => {
    const title = document.querySelector('.modal-title').getBoundingClientRect()
    const bounds = wallet.getBoundingClientRect()
    const overlap = bounds.left < title.right && bounds.right > title.left && bounds.top < title.bottom && bounds.bottom > title.top
    return !overlap && bounds.left >= 0 && bounds.right <= window.innerWidth
  })
  expect(headerFits).toBe(true)
  const path = testInfo.outputPath(`${name}.png`)
  await page.screenshot({ path, animations: 'disabled' })
  await testInfo.attach(name, { path, contentType: 'image/png' })
}

async function verifyLightTrails(page) {
  await expect(action(page, 'shop-color-gold')).toHaveAttribute('aria-pressed', 'true')
  const trails = action(page, 'shop-item-lightTrails')
  await expect(trails).toHaveAttribute('aria-pressed', 'true')
  const sample = await trails.locator('.shop-item-sample').evaluate(element =>
    getComputedStyle(element).getPropertyValue('--finish-sample'))
  expect(sample).toContain('#9dd5ff')
  // With the normal two-color palette, the whole showroom and catalog fit together.
  await page.locator('.shop-modal .modal-body').evaluate(body => { body.scrollTop = 0 })
  await expect(page.locator('.shop-car-picker')).toBeInViewport({ ratio: 0.99 })
  await expect(action(page, 'shop-drive')).toBeInViewport({ ratio: 0.99 })
  await expect(page.locator('.shop-vehicle-art canvas')).toBeInViewport({ ratio: 0.99 })
  await expect(action(page, 'shop-color-gold')).toBeInViewport({ ratio: 0.99 })
  for (const item of ['neon', 'streaks', 'smoke', 'lightTrails']) {
    const tile = action(page, `shop-item-${item}`)
    await expect(tile).toBeInViewport({ ratio: 0.99 })
    expect(await tile.evaluate(button => {
      const bounds = button.getBoundingClientRect()
      return bounds.width >= 44 && bounds.height >= 44 &&
        button.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2))
    })).toBe(true)
  }
  await expect(action(page, 'shop-buy')).toBeInViewport({ ratio: 0.99 })
}

test('captures the mobile Shop, Max quantity and exact Metallic confirmation', async ({ page, baseURL }, testInfo) => {
  await page.setViewportSize(VIEWPORT)
  const unexpected = await mountStorefront(page, baseURL)
  await expect(page.getByLabel('Shop wallet')).toContainText('153 coins')
  await expect(action(page, 'shop-item-metallic')).toHaveAttribute('aria-label', 'Metallic, 200 coins, Featured')
  await expect(page.locator('.shop-purchase-dock')).toContainText('200 coins')
  await expect(action(page, 'shop-buy')).toHaveText('Get coins')
  await expect(page.getByRole('region', { name: 'Selected cosmetic' }).locator('canvas')).toBeVisible()
  await expect(action(page, 'shop-buy')).toBeInViewport({ ratio: 0.99 })
  await expect(action(page, 'shop-drive')).toBeInViewport({ ratio: 0.99 })
  await expect(action(page, 'shop-item-smoke')).toHaveCount(0)
  await expect(action(page, 'shop-item-pearlescent')).toBeInViewport({ ratio: 0.99 })
  await capture(page, testInfo, '01-shop-blue-metallic-390x844')
  for (const item of ['chrome', 'pearlescent', 'neon', 'streaks', 'smoke', 'lightTrails', 'metallic']) {
    const category = ['neon', 'streaks', 'smoke', 'lightTrails'].includes(item) ? 'effects' : 'finishes'
    const tab = action(page, `shop-category-${category}`)
    if (await tab.getAttribute('aria-pressed') !== 'true') await tab.tap()
    await expect(action(page, category === 'effects' ? 'shop-item-metallic' : 'shop-item-smoke')).toHaveCount(0)
    await action(page, `shop-item-${item}`).tap()
    await expect(action(page, `shop-item-${item}`)).toHaveAttribute('aria-pressed', 'true')
    if (item === 'streaks' || item === 'smoke' || item === 'lightTrails') await action(page, 'shop-color-gold').tap()
    if (item === 'lightTrails') await verifyLightTrails(page)
    if (item === 'metallic') break
    await expect(action(page, 'shop-drive')).toBeEnabled()
    await capture(page, testInfo, `04-blue-${item}-390x844`)
  }

  for (const viewport of [{ width: 320, height: 680 }, { width: 780, height: 360 }]) {
    await page.setViewportSize(viewport)
    const buy = action(page, 'shop-buy')
    await page.locator('.shop-modal .modal-body').evaluate(body => { body.scrollTop = 0 })
    await expect(page.locator('.shop-car-picker')).toBeInViewport({ ratio: 0.99 })
    await expect(buy).toBeInViewport({ ratio: 0.99 })
    await expect(action(page, 'shop-drive')).toBeInViewport({ ratio: 0.99 })
    await expect(action(page, 'shop-item-pearlescent')).toBeInViewport({ ratio: 0.99 })
    await capture(page, testInfo, `01-shop-blue-metallic-${viewport.width}x${viewport.height}`)
    await action(page, 'shop-category-effects').tap()
    await action(page, 'shop-item-lightTrails').tap()
    await action(page, 'shop-color-gold').tap()
    await verifyLightTrails(page)
    await capture(page, testInfo, `05-blue-lightTrails-${viewport.width}x${viewport.height}`)
    await action(page, 'shop-category-finishes').tap()
    await action(page, 'shop-item-metallic').tap()
  }
  await page.setViewportSize(VIEWPORT)
  await action(page, 'shop-buy').tap()
  for (let count = 0; count < 4; count++) await action(page, 'shop-cans-silver-decrease').tap()
  await action(page, 'shop-cans-gold-max').tap()
  await expect(page.getByLabel('Gold cans selected')).toHaveText('6 / 6')
  await expect(page.getByLabel('Silver cans selected')).toHaveText('4 / 8')
  await capture(page, testInfo, '02-shop-quantity-max-390x844')

  await action(page, 'shop-review').tap()
  const review = page.getByRole('region', { name: 'Confirm Shop transaction' })
  await expect(review).toContainText('Price: 200 coins')
  await expect(review).toContainText('4 Silver cans')
  await expect(review).toContainText('6 Gold cans')
  await expect(review).toContainText('Coins added: 50')
  await expect(review).toContainText('Coins remaining: 3')
  await capture(page, testInfo, '03-shop-review-390x844')
  expect(unexpected).toEqual([])
})

test('shows a confirmed Metallic unlock with previously earned equipment and no purchase request', async ({ page, baseURL }, testInfo) => {
  await page.setViewportSize(VIEWPORT)
  const unexpected = await mountStorefront(page, baseURL)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(async () => {
    const { showShopReveal } = await import('/src/ui/components/shopReveal.ts')
    const operationId = '00000000-0000-4000-8000-000000000151'
    const receipt = {
      operationId, timestamp: 1_000, credited: 50, spent: 200, balance: 3,
      command: { kind: 'purchase', key: { car: 'blue', item: 'metallic' }, price: 200, operationId,
        rate: 5, offerRevision: 1, expectedRevision: 4, lines: [{ color: 'silver', count: 4 }, { color: 'gold', count: 6 }] },
    }
    showShopReveal(document.querySelector('.shop-modal'), {
      receipt, appearance: { car: 'blue', paint: 'factory', finish: 'metallic', neon: 'gold' },
      quality: 'high', feedback: { handle() {} }, onEquip: async () => {}, onDone() {},
    })
  })
  await expect(page.locator('.shop-reveal h2')).toHaveText('Metallic unlocked')
  await expect(action(page, 'shop-reveal-equip')).toBeInViewport({ ratio: .99 })
  await expect(action(page, 'shop-reveal-done')).toBeInViewport({ ratio: .99 })
  await page.screenshot({ path: testInfo.outputPath('purchase.png'), animations: 'disabled' })
  await testInfo.attach('05-metallic-unlocked-390x844', { path: testInfo.outputPath('purchase.png'), contentType: 'image/png' })
  await action(page, 'shop-reveal-done').tap()
  await expect(page.getByLabel('Shop wallet')).toBeVisible()
  expect(unexpected).toEqual([])
})


test('keeps every earned color clear of checkout in both orientations', async ({ page, baseURL }, testInfo) => {
  await page.setViewportSize(VIEWPORT)
  await mountStorefront(page, baseURL, true)
  await action(page, 'shop-category-effects').tap()
  await action(page, 'shop-item-neon').tap()
  const colors = page.locator('.garage-shop-colors button')
  expect(await colors.count()).toBeGreaterThanOrEqual(16)
  for (const viewport of [VIEWPORT, { width: 780, height: 360 }, { width: 320, height: 680 }]) {
    await page.setViewportSize(viewport)
    await page.locator('.shop-modal .modal-body').evaluate(body => { body.scrollTop = 0 })
    // Check the lens before tapping a color can remount it after rotation.
    const floor = await page.locator('.shop-browsing .modal-card').evaluate(card =>
      getComputedStyle(card, '::before').backgroundImage)
    expect(floor).toContain(viewport.width > viewport.height ? 'garage-wide.webp' : 'garage.webp')
    await expect(page.locator('.shop-catalog .lg-surface__copy')).toHaveCSS('background-image', floor, { pseudo: 'before' })
    const dock = await page.locator('.shop-purchase-dock').boundingBox()
    expect(await colors.evaluateAll((buttons, top) => buttons.every(button => {
      const rect = button.getBoundingClientRect()
      return rect.width >= 44 && rect.height >= 44 && rect.bottom <= top
    }), dock.y)).toBe(true)
    await capture(page, testInfo, `shop-palette-${viewport.width}x${viewport.height}`)
    await colors.last().tap()
    await expect(colors.last()).toHaveAttribute('aria-pressed', 'true')
  }
})
