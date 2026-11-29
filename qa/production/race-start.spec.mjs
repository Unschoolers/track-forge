import { expect, test } from '@playwright/test'

test.use({ viewport: { width: 844, height: 390 } })

const gameBundle = /\/assets\/main-[^/]+\.js$/
const startButton = (page) => page.getByRole('button', { name: /^tap to start$/i })

test('shows the title during startup and starts a mobile race in the production bundle', async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  let releaseBundle
  const heldBundle = new Promise(resolve => { releaseBundle = resolve })
  await page.route(gameBundle, async route => {
    await heldBundle
    await route.continue()
  })
  try {
    await page.goto('/', { waitUntil: 'commit' })
    await expect(page.getByRole('heading', { name: 'Track Forge', exact: true })).toBeVisible()
    await expect(page.getByRole('status')).toHaveText(/Loading (Track Forge|artwork).*\d+%/)
    await expect(page.getByRole('progressbar', { name: 'Loading progress' })).toBeVisible()
    await expect(startButton(page)).toHaveCount(0)
    await expect(page.locator('#app')).toHaveAttribute('inert', '')
  } finally {
    releaseBundle()
  }
  await expect(startButton(page)).toBeVisible()
  await expect(page.locator('#title-screen')).toHaveAttribute('data-reveal', 'complete')
  await expect(page.locator('.title-screen__forge-scan')).not.toHaveAttribute('data-title-optics', '')
  await expect(startButton(page).locator('lg-panel .lg-surface__copy')).toBeAttached()
  const artwork = await page.locator('#title-artwork').evaluate(image => image.src)
  await expect(page.locator('#title-progress')).toHaveJSProperty('value', 100)
  await expect(page.locator('#title-progress')).toBeHidden()
  await expect(page.locator('#game-container canvas')).toBeAttached()
  await startButton(page).tap()
  await expect(page.locator('#title-screen')).toHaveCount(0)
  // A new installation must complete player-name onboarding before racing.
  const playerName = page.getByRole('dialog', { name: 'Choose your player name' })
  await expect(playerName).toBeVisible()
  await playerName.getByRole('textbox', { name: 'PLAYER NAME' }).fill('Production QA')
  await playerName.getByRole('button', { name: "LET'S RACE" }).tap()
  await expect(playerName).toHaveCount(0)
  await expect.poll(() => page.locator('.home-artwork').evaluate(el => getComputedStyle(el).backgroundImage)).toContain(artwork)
  await page.getByRole('button', { name: 'Race', exact: true }).tap()
  await page.getByRole('button', { name: 'Race Harbor Grid', exact: true }).tap()
  await page.getByRole('dialog', { name: 'Race setup' })
    .getByRole('button', { name: 'Start Race', exact: true }).tap()

  const race = page.locator('[data-screen="race"]')
  await expect(race).toBeVisible()
  await expect(race.locator('[data-race-countdown]')).toHaveText(/^[123]$/)
  const clock = race.locator('[data-race-time]')
  await expect.poll(async () => Number((await clock.textContent() ?? '').replace(/[:.]/g, '')))
    .toBeGreaterThan(0)
  expect(errors).toEqual([])
})

test('supports keyboard entry and reduced motion in portrait', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expect(startButton(page)).toBeFocused()
  await expect(page.locator('#title-screen')).toHaveAttribute('data-reveal', 'complete')
  const scan = page.locator('.title-screen__forge-scan')
  expect(await scan.evaluate(el => getComputedStyle(el).animationName)).toBe('none')
  await expect(scan).not.toHaveAttribute('data-title-optics', '')
  const [brand, art, action] = await Promise.all([
    page.locator('.title-screen__brand').boundingBox(),
    page.locator('.title-screen__art').boundingBox(),
    startButton(page).boundingBox(),
  ])
  expect(brand.y + brand.height).toBeLessThanOrEqual(art.y)
  expect(art.y).toBeLessThan(action.y)
  expect(art.y + art.height).toBeGreaterThanOrEqual(action.y + action.height)
  // The fade must begin at the photo itself, not the empty letterbox inside a
  // larger object-fit container. Check both a regular and extra-tall phone.
  for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 920 }]) {
    await page.setViewportSize(viewport)
    const photo = page.locator('#title-artwork')
    await expect.poll(() => photo.evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true)
    const layout = await photo.evaluate(image => {
      const bounds = image.getBoundingClientRect()
      const style = getComputedStyle(image)
      return { width: bounds.width, height: bounds.height, bottom: bounds.bottom,
        naturalRatio: image.naturalWidth / image.naturalHeight, mask: style.maskImage }
    })
    const start = await startButton(page).boundingBox()
    expect(layout.width / layout.height).toBeCloseTo(layout.naturalRatio, 2)
    expect(layout.width).toBeLessThanOrEqual(viewport.width + 1)
    expect(layout.bottom).toBeGreaterThanOrEqual(start.y + start.height)
    expect(layout.mask).toContain('26%')
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(startButton(page).locator('lg-panel')).toHaveAttribute('refraction', '32')
  await expect(startButton(page)).toHaveCSS('color', 'rgb(255, 245, 237)')
  expect(action.y + action.height).toBeLessThanOrEqual(844)
  await page.keyboard.press('Enter')
  await expect(page.locator('#title-screen')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Race', exact: true })).toBeFocused()
})

test('offers a retry when the game bundle fails to load', async ({ page }) => {
  let bundleAvailable = false
  await page.route(gameBundle, route => bundleAvailable ? route.continue() : route.abort())
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveText('Track Forge couldn’t load.')
  bundleAvailable = true
  await page.getByRole('button', { name: /^try again$/i }).tap()
  await expect(startButton(page)).toBeVisible()
})

test('reports an artwork failure while the game bundle is still loading', async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  let releaseBundle
  const heldBundle = new Promise(resolve => { releaseBundle = resolve })
  await page.route(gameBundle, async route => {
    await heldBundle
    await route.continue()
  })
  let blockedAtlas = false
  await page.route(/\/assets\/shared-[^/]+\.webp$/, route => {
    blockedAtlas = true
    return route.abort()
  })
  try {
    await page.goto('/', { waitUntil: 'commit' })
    await expect(page.getByRole('button', { name: /^try again$/i })).toBeVisible()
    expect(blockedAtlas).toBe(true)
    await expect(page.getByRole('status')).toHaveText('Track Forge couldn’t load.')
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)))
    await expect.poll(() => errors).toEqual([])
  } finally {
    releaseBundle()
  }
})
