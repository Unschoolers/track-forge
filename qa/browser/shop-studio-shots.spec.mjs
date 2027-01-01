import { expect, test } from '@playwright/test'

const QA_API = 'https://shop-studio.qa.invalid'
const QA_CREDENTIAL = 'shop-studio-synthetic-owner'
const QA_ID = 'admin-00000000000000000000000000000000'
const QA_TOKEN = `tfa1.${QA_ID}.synthetic`
const LISTING_START = Date.parse('2027-01-02T10:00:00Z')
const SALE_END = Date.parse('2027-01-02T11:00:00Z')
const LISTING_END = Date.parse('2027-01-02T12:00:00Z')
const GOOGLE_FIXTURE = `window.google = { accounts: { id: {
  initialize(options) { this.callback = options.callback },
  renderButton(slot) {
    const button = document.createElement('button')
    button.textContent = 'Sign in as QA owner'
    button.onclick = () => this.callback({ credential: ${JSON.stringify(QA_CREDENTIAL)} })
    slot.append(button)
  },
  disableAutoSelect() {},
} } }`

function shopFixture() {
  const prices = { metallic: 200, chrome: 200, pearlescent: 300, neon: 100, streaks: 100, smoke: 100, lightTrails: 200 }
  const listings = ['blue', 'red', 'green', 'yellow'].flatMap(car =>
    Object.entries(prices).map(([item, price]) => ({ car, item, published: true, price })))
  Object.assign(listings[0], {
    featured: true,
    window: { startsAt: LISTING_START, endsAt: LISTING_END },
    discount: { price: 150, startsAt: LISTING_START, endsAt: SALE_END },
  })
  return { config: { revision: 2, rate: 6, listings }, history: [] }
}

async function mockRaceControl(page, localOrigin) {
  const shopRequests = []
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === localOrigin) return route.continue()
    return route.abort()
  })
  await page.route('https://accounts.google.com/gsi/client', route =>
    route.fulfill({ contentType: 'application/javascript', body: GOOGLE_FIXTURE }))
  await page.route('**/src/ui/admin/main.ts', async route => {
    const response = await route.fetch()
    const source = await response.text()
    const body = source
      .replaceAll('import.meta.env.VITE_TRACKFORGE_ADMIN_API_URL', JSON.stringify(QA_API))
      .replaceAll('import.meta.env.VITE_TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', JSON.stringify('shop-studio-qa-client'))
    expect(body).not.toBe(source)
    await route.fulfill({ response, body })
  })
  await page.route(`${QA_API}/api/trackforge/admin/**`, async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/api/trackforge/admin/', '')
    const headers = {
      'Access-Control-Allow-Origin': localOrigin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (path === 'session/exchange') {
      expect(request.headers().authorization).toBe(`Bearer ${QA_CREDENTIAL}`)
      const now = Date.now()
      return route.fulfill({ headers, json: { id: QA_ID, accessToken: QA_TOKEN, accessExpiresAt: now + 120_000, expiresAt: now + 600_000 } })
    }
    expect(request.headers().authorization).toBe(`Bearer ${QA_TOKEN}`)
    if (path === 'shop-config') {
      shopRequests.push(request.method())
      expect(request.method()).toBe('GET')
      return route.fulfill({ headers, json: shopFixture() })
    }
    if (path === 'review') return route.fulfill({ headers, json: { total: 0, needsReview: 0, cases: [] } })
    return route.fulfill({ status: 503, headers, json: { error: 'Unavailable in Shop Studio QA.' } })
  })
  return shopRequests
}

async function capture(page, testInfo, name) {
  const path = testInfo.outputPath(`${name}.png`)
  await page.screenshot({ path, animations: 'disabled' })
  await testInfo.attach(name, { path, contentType: 'image/png' })
}

async function enterShopStudio(page, baseURL) {
  const shopRequests = await mockRaceControl(page, new URL(baseURL).origin)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/apps/admin/')
  await page.getByRole('button', { name: 'Sign in as QA owner' }).tap()
  await page.getByRole('button', { name: 'More', exact: true }).tap()
  await page.locator('.admin-nav-mobile-panel').getByRole('button', { name: 'Shop Studio', exact: true }).tap()
  await expect(page.getByRole('heading', { name: 'Shop Studio', exact: true })).toBeVisible()
  return shopRequests
}

test('Shop Studio opens real mobile artwork with a read-only admin session', async ({ page, baseURL }, testInfo) => {
  const shopRequests = await enterShopStudio(page, baseURL)
  await expect(page.getByLabel('Metallic for all colors')).toHaveValue('200')
  await page.getByRole('button', { name: 'Metallic by color', exact: true }).tap()
  await expect(page.getByRole('img', { name: 'Blue · Metallic finish' })).toBeVisible()
  // Keep one real datetime input and layout/scroll checks at both mobile sizes.
  const sale = page.getByText('On sale · 150 coins (base 200) · Featured', { exact: true })
  await page.getByLabel('Preview time (UTC)').fill('2027-01-02T10:15')
  await expect(sale).toBeVisible()
  await capture(page, testInfo, 'shop-studio-sale-390x844')
  await page.setViewportSize({ width: 320, height: 680 })
  const price = page.getByRole('region', { name: 'Blue · Metallic' }).getByLabel('Sale price (coins)')
  await price.scrollIntoViewIfNeeded()
  await expect(price).toBeVisible()
  await page.setViewportSize({ width: 780, height: 360 })
  await sale.scrollIntoViewIfNeeded()
  await expect(sale).toBeVisible()
  expect(shopRequests).toContain('GET')
  expect(shopRequests.every(method => method === 'GET')).toBe(true)
})

// Extended captures are visual review, not a second functional CI gate.
// Exact schedule, rate and draft invariants run in tests/ui/shopSchedule.test.ts.
test('captures Shop Studio rehearsal and draft terms on mobile Chromium', { tag: '@shop-visual' }, async ({ page, baseURL }, testInfo) => {
  const shopRequests = await enterShopStudio(page, baseURL)
  await expect(page.getByLabel('Metallic for all colors')).toHaveValue('200')
  await capture(page, testInfo, 'shop-studio-prices-390x844')
  await page.getByRole('button', { name: 'Metallic by color', exact: true }).tap()
  await expect(page.getByRole('img', { name: 'Blue · Metallic finish' })).toBeVisible()
  const previewTime = page.getByLabel('Preview time (UTC)')
  await previewTime.fill('2027-01-02T10:15')
  await expect(page.getByText('On sale · 150 coins (base 200) · Featured', { exact: true })).toBeVisible()
  await capture(page, testInfo, 'shop-studio-sale-390x844')

  await page.setViewportSize({ width: 320, height: 680 })
  const terms = page.getByRole('group', { name: 'Draft terms' })
  await terms.getByLabel('Coins per eligible SR can').fill('7')
  const listing = terms.getByRole('region', { name: 'Blue · Metallic' })
  const price = listing.getByLabel('Sale price (coins)')
  await price.scrollIntoViewIfNeeded()
  await expect(price).toHaveValue('150')
  await expect(page.getByRole('button', { name: 'Publish changes', exact: true })).toBeEnabled()
  await capture(page, testInfo, 'shop-studio-draft-320x680')

  await page.setViewportSize({ width: 780, height: 360 })
  await previewTime.fill('2027-01-02T12:00')
  const closed = page.getByText('Listing ended', { exact: true })
  await closed.scrollIntoViewIfNeeded()
  await expect(closed).toBeVisible()
  await capture(page, testInfo, 'shop-studio-closed-780x360')
  expect(shopRequests).toContain('GET')
  expect(shopRequests.every(method => method === 'GET')).toBe(true)
})
