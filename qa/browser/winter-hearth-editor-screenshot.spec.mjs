import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('capture corrected Winter Hearth Home background editor in portrait', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/background-editor-preview', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
      <link rel="stylesheet" href="/src/styles/title-screen.css">
      <link rel="stylesheet" href="/src/styles/app.css">
      <div id="app"><div id="ui-root" data-graphics-quality="medium"></div></div>`,
  }))
  await page.goto('/background-editor-preview')
  await page.evaluate(async () => {
    const { createHomeScreen } = await import('/src/ui/screens/homeScreen.ts')
    const { attachMenuGlass } = await import('/src/ui/menu/menuGlass.ts')
    const { newQuestLedger } = await import('/src/domain/progression/quests.ts')
    const noop = () => undefined
    const screen = createHomeScreen({
      preferences: { car: 'blue', difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true },
      raceAgainTrackName: 'Harbor Grid',
      quests: {
        ledger: newQuestLedger(0), error: null, selectedBackgroundId: null,
        ownedOutfits: ['blue:winter-legends-2026-legendary'], equippedOutfits: { blue: 'blue:winter-legends-2026-legendary' },
        backgroundAwards: [
          { id: 'theme:hearth', seasonId: 'winter-legends-2026', title: 'Winter Legends', artwork: 'hearth', acquiredAt: 1 },
          { id: 'theme:blue', seasonId: 'winter-legends-2026', title: 'Blue Circuit', artwork: 'blue', acquiredAt: 2 },
          { id: 'theme:green', seasonId: 'winter-legends-2026', title: 'Green Circuit', artwork: 'green', acquiredAt: 3 },
        ],
      },
    }, {
      race: noop, raceAgain: noop, edit: noop, options: noop, garage: noop, collection: noop,
      placeRacer: () => true, selectBackground: async () => undefined,
    })
    const root = document.querySelector('#ui-root')
    root.append(screen)
    attachMenuGlass(root, screen)
    await document.fonts.ready
  })
  await page.locator('[data-action="place-racer"]').click()
  const picker = page.locator('select[aria-label="Home background"]')
  await expect(picker).toBeVisible()
  await picker.selectOption('theme:hearth')
  await expect(picker).toHaveValue('theme:hearth')
  await page.evaluate(async () => {
    const artwork = document.querySelector('.home-artwork')
    const value = artwork.style.getPropertyValue('--session-artwork-image')
    const url = JSON.parse(value.slice(4, -1))
    if (!url.includes('hearth.webp')) throw new Error(`Unexpected winter scene URL: ${url}`)
    const image = new Image()
    image.src = url
    await image.decode()
    await Promise.all(Array.from(document.images, image => image.decode().catch(() => undefined)))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  const screenshot = await page.screenshot({ type: 'jpeg', quality: 82, animations: 'disabled' })
  await testInfo.attach('home-background-editor', { body: screenshot, contentType: 'image/jpeg' })
  const encoded = screenshot.toString('base64')
  const chunks = encoded.match(/.{1,1500}/g)
  console.log(`BG_EDITOR_JPEG_SHA256 ${createHash('sha256').update(screenshot).digest('hex')}`)
  chunks.forEach((chunk, index) => {
    console.log(`BG_EDITOR_JPEG_CHUNK ${index + 1}/${chunks.length} ${chunk}`)
  })
})
