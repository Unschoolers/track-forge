import { expect, test } from '@playwright/test'
import { enterTrackForge } from '../enter-game.mjs'
import { seedOwnedTrack } from './owned-track.mjs'

async function openPicker(page) {
  await page.goto('/?qa')
  await enterTrackForge(page)
  await page.getByRole('button', { name: 'Race', exact: true }).click()
  return page.getByRole('dialog', { name: 'Choose a track' })
}

test('home optics and Options layout remain accessible', async ({ page }, testInfo) => {
  await test.step("Home optics and accessibility", async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/?qa')
    await enterTrackForge(page)
    const actions = page.locator('.home-screen button.tf-menu-action:visible')
    const race = page.getByRole('button', { name: 'Race', exact: true })
    await expect(race).toHaveAttribute('data-liquid-glass', '')
    await expect(race.locator('lg-panel .lg-surface__glass')).toHaveCSS('filter', /url\(/)
    expect(await actions.count()).toBeGreaterThanOrEqual(4)
    // Independent actions own a lens. Controls inside a shared glass surface
    // use the surface's single lens and must never mount their own.
    await expect.poll(() => actions.evaluateAll(buttons => {
      let independent = 0
      let grouped = 0
      const violations = []
      for (const button of buttons) {
        const group = button.closest('[data-ui-surface="glass"]')
        const lenses = button.querySelectorAll(':scope > lg-panel').length
        if (group && group !== button) {
          grouped++
          if (lenses !== 0 || group.querySelectorAll(':scope > lg-panel').length !== 1) {
            violations.push(button.textContent)
          }
        } else {
          independent++
          if (lenses !== 1) violations.push(button.textContent)
        }
      }
      return { independent: independent > 0, grouped: grouped > 0, violations }
    })).toEqual({ independent: true, grouped: true, violations: [] })
    await expect(page.locator('.home-screen [hidden] lg-panel, .home-screen details:not([open]) lg-panel')).toHaveCount(0)
    await expect(race.locator('lg-panel')).toHaveAttribute('aria-hidden', 'true')
    await expect(race.locator('lg-panel')).toHaveCSS('pointer-events', 'none')
    // The upstream tint and shadow must share one moving rim while the native
    // button keeps its hit area. A synthetic touch is cancelled without navigation.
    // Read all three rectangles synchronously in the same browser frame.
    // Separate locator.boundingBox calls can straddle a spring update.
    const measurePressGeometry = () => race.evaluate(button => {
      const bounds = node => {
        const { x, y, width, height } = node.getBoundingClientRect()
        return { x, y, width, height }
      }
      const tint = button.querySelector('lg-panel .lg-surface__tint')
      const shadow = button.querySelector('lg-panel .lg-surface__shadow')
      if (!tint || !shadow) throw new Error('Missing optical surface')
      return { native: bounds(button), tint: bounds(tint), shadow: bounds(shadow) }
    })
    const { native: nativeBounds, tint: initialTint } = await measurePressGeometry()
    const contact = { pointerId: 23, pointerType: 'touch', button: 0,
      clientX: nativeBounds.x + nativeBounds.width / 2, clientY: nativeBounds.y + nativeBounds.height / 2 }
    await race.dispatchEvent('pointerdown', contact)
    await expect(race).toHaveAttribute('data-glass-pressed', '')
    await expect(race).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)')
    await expect(race.locator('.tf-glass-touch')).toHaveCSS('display', 'none')
    await expect.poll(async () => (await measurePressGeometry()).tint.width).toBeGreaterThan(initialTint.width + 5)
    const pressed = await measurePressGeometry()
    expect(pressed.tint.width).toBeGreaterThan(initialTint.width + 5)
    expect(pressed.shadow).toEqual(pressed.tint)
    expect(pressed.native).toEqual(nativeBounds)
    await testInfo.attach('liquidglass-home-pressed', { body: await page.screenshot(), contentType: 'image/png' })
    await race.dispatchEvent('pointercancel', contact)
    await expect(race).not.toHaveAttribute('data-glass-pressed', '')
    await expect.poll(async () => Math.abs((await measurePressGeometry()).tint.width - initialTint.width)).toBeLessThan(0.5)
    await testInfo.attach('liquidglass-home-portrait', { body: await page.screenshot(), contentType: 'image/png' })
    // The shared token policy must remain opaque and readable when optics are disabled.
    await page.emulateMedia({ contrast: 'more' })
    await expect(page.locator('.home-screen lg-panel')).toHaveCount(0)
    await expect(race).toHaveCSS('background-color', 'rgb(255, 146, 92)')
    await expect(race).toHaveCSS('background-image', 'none')
    await expect(race).toHaveCSS('backdrop-filter', 'none')
    await page.emulateMedia({ contrast: 'no-preference' })
    await expect(race.locator('lg-panel .lg-surface__glass')).toHaveCSS('filter', /url\(/)
    await race.click()
    await expect(page.getByRole('dialog', { name: 'Choose a track' })).toBeVisible()
    await expect(page.locator('.home-screen lg-panel')).toHaveCount(0)
  })
  await test.step("Options fixed chrome", async () => {
    await page.getByRole('dialog', { name: 'Choose a track' }).getByRole('button', { name: 'BACK', exact: true }).click()
    await page.getByRole('button', { name: 'Options', exact: true }).click()
    const options = page.getByRole('dialog', { name: 'Options' })
    const tabs = options.getByRole('tab')
    const body = options.locator('.modal-body')
    const measure = () => options.evaluate(card => {
      const overlay = card.parentElement
      const { paddingTop, paddingBottom } = getComputedStyle(overlay)
      const outer = overlay.getBoundingClientRect()
      const bounds = card.getBoundingClientRect()
      return {
        top: bounds.top,
        bottom: bounds.bottom,
        availableTop: outer.top + parseFloat(paddingTop),
        availableBottom: outer.bottom - parseFloat(paddingBottom),
        headerTop: card.querySelector('.modal-header').getBoundingClientRect().top,
        tabsTop: card.querySelector('.options-tab-list').getBoundingClientRect().top,
        footerBottom: card.querySelector('.modal-footer').getBoundingClientRect().bottom,
      }
    })
    for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(viewport)
      await options.getByRole('tab', { name: 'race', exact: true }).click()
      await expect(options.locator('.options-tab-list > lg-panel .lg-surface__glass')).toHaveCSS('filter', /url\(/)
      const baseline = await measure()
      await testInfo.attach(`options-glass-${viewport.width}x${viewport.height}`, { body: await options.screenshot(), contentType: 'image/png' })
      expect(baseline.top).toBeCloseTo(baseline.availableTop, 0)
      expect(baseline.bottom).toBeCloseTo(baseline.availableBottom, 0)
      for (const tab of await tabs.all()) {
        await tab.click()
        expect(await measure()).toEqual(baseline)
        await expect(options.getByRole('button', { name: 'DONE', exact: true })).toBeInViewport()
      }
      await options.getByRole('tab', { name: 'controls', exact: true }).click()
      if (viewport.height < viewport.width) {
        expect(await body.evaluate(node => node.scrollHeight - node.clientHeight)).toBeGreaterThan(0)
        await body.evaluate(node => { node.scrollTop = node.scrollHeight })
        expect(await body.evaluate(node => node.scrollTop)).toBeGreaterThan(0)
        expect(await measure()).toEqual(baseline)
      }
    }
  })
})

async function openLayoutFixture(page) {
  await page.route('**/menu-layout', route => route.fulfill({ contentType: 'text/html', body: `
    <!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
    <link rel="stylesheet" href="/src/styles/title-screen.css">
    <link rel="stylesheet" href="/src/styles/app.css">
    <div id="app"><div id="ui-root" data-graphics-quality="medium"></div></div>` }))
  await page.goto('/menu-layout')
}

test('landscape Home groups the pass with player controls and leaves room for the logo', async ({ page }) => {
  // Render the real component without depending on an active season or a signed-in account.
  await openLayoutFixture(page)
  await page.evaluate(async () => {
    const { createHomeScreen } = await import('/src/ui/screens/homeScreen.ts')
    const { attachMenuGlass } = await import('/src/ui/menu/menuGlass.ts')
    const noop = () => undefined
    const screen = createHomeScreen({
      preferences: { displayName: 'Mobile QA' }, raceAgainTrackName: 'Harbor Grid',
      career: { progress: { totalXp: 3300, claimedLevels: [2], mastery: {} } },
    }, {
      profile: noop, career: noop, inbox: noop, unreadInbox: 2, options: noop, forgePass: noop,
      race: noop, raceAgain: noop, cup: noop, nearby: noop, edit: noop, garage: noop, collection: noop,
    })
    const root = document.querySelector('#ui-root')
    root.append(screen)
    attachMenuGlass(root, screen)
    await document.fonts.ready
  })
  const pass = page.locator('.pass-shortcut')
  await expect(pass).toHaveAttribute('data-liquid-glass', '')
  for (const viewport of [{ width: 640, height: 320 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport)
    const header = await page.locator('.tf-menu-header').boundingBox()
    const logo = await page.locator('.home-brand').boundingBox()
    const shortcut = await pass.boundingBox()
    const modes = await page.locator('.home-modes').boundingBox()
    expect(logo.x - header.x - header.width).toBeGreaterThanOrEqual(20)
    expect(shortcut.x).toBeCloseTo(modes.x, 0)
    expect(shortcut.width).toBeCloseTo(modes.width, 0)
    expect(shortcut.y).toBeGreaterThan(header.y + header.height)
    expect(shortcut.y + shortcut.height).toBeLessThan(modes.y)
    await expect(page.locator('.home-navigation')).toBeInViewport({ ratio: 1 })
  }
})

test('track library keeps its layout, cards and scroll across filters', async ({ page }) => {

  const longName = 'A Long Track Title at Max Length'
  expect(longName).toHaveLength(32)
  await seedOwnedTrack(page, 'cityscape', longName)
  const picker = await openPicker(page)
  await test.step("Full-screen filtering", async () => {
    const all = picker.getByRole('button', { name: 'All circuits', exact: true })
    const favorites = picker.getByRole('button', { name: 'Favorites', exact: true })
    const cards = picker.locator('.track-card')
    const measure = () => picker.evaluate(card => {
      const overlay = card.parentElement
      const style = getComputedStyle(overlay)
      const outer = overlay.getBoundingClientRect()
      const bounds = card.getBoundingClientRect()
      const rect = selector => {
        const { x, y, width, height } = card.querySelector(selector).getBoundingClientRect()
        return { x, y, width, height }
      }
      return {
        x: bounds.x, y: bounds.y, right: bounds.right, bottom: bounds.bottom,
        availableLeft: outer.left + parseFloat(style.paddingLeft),
        availableTop: outer.top + parseFloat(style.paddingTop),
        availableRight: outer.right - parseFloat(style.paddingRight),
        availableBottom: outer.bottom - parseFloat(style.paddingBottom),
        header: rect('.modal-header'), footer: rect('.modal-footer'),
      }
    })
    for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(viewport)
      await all.click()
      const baseline = await measure()
      expect(baseline.x).toBeCloseTo(baseline.availableLeft, 0)
      expect(baseline.y).toBeCloseTo(baseline.availableTop, 0)
      expect(baseline.right).toBeCloseTo(baseline.availableRight, 0)
      expect(baseline.bottom).toBeCloseTo(baseline.availableBottom, 0)
      await expect(cards.first()).toBeVisible()
      const total = await cards.count()
      expect(total).toBeGreaterThan(1)
      await expect(picker.locator('.track-library-toolbar > lg-panel .lg-surface__glass')).toHaveCSS('filter', /url\(/)
      const toolbar = await picker.locator('.track-library-toolbar').boundingBox()
      await favorites.click()
      await expect(cards).toHaveCount(0)
      await expect(picker.locator('.empty-state')).toBeVisible()
      expect(await measure()).toEqual(baseline)
      expect(await picker.locator('.track-library-toolbar').boundingBox()).toEqual(toolbar)
      await all.click()
      // Filter behavior (add/remove, empty search and restoration) is covered
      // at the DomUiHost boundary. Keep representative one-card and search
      // layout checks once, plus empty/full geometry at every viewport.
      if (viewport.width === 390) {
        const add = picker.getByRole('button', { name: `Add ${longName} to favorites`, exact: true })
        await add.click()
        await favorites.click()
        await expect(cards).toHaveCount(1)
        expect(await measure()).toEqual(baseline)
        await expect(picker.locator('[data-action="library-back"]')).toBeInViewport()
        await expect(picker.locator('[data-action="import-track-file"]')).toBeInViewport()
        await picker.getByRole('button', { name: 'Search circuits' }).click()
        const search = picker.getByRole('searchbox', { name: 'Search tracks' })
        await search.fill('No such track 42')
        await expect(cards).toHaveCount(0)
        expect(await measure()).toEqual(baseline)
        await picker.getByRole('button', { name: 'Close search' }).click()
        await expect(cards).toHaveCount(1)
        await picker.getByRole('button', { name: `Remove ${longName} from favorites`, exact: true }).click()
        await expect(cards).toHaveCount(0)
      }
      await all.click()
      await expect(cards).toHaveCount(total)
      expect(await measure()).toEqual(baseline)
    }
  })
  await test.step("Responsive card layout", async () => {
    for (const viewport of [{ width: 320, height: 740 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(viewport)
      await expect(picker.locator('.track-library-search')).toBeHidden()
      await expect(picker.locator('.track-card-favorite').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(picker.locator('.track-menu-trigger').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      const firstCard = picker.locator('.track-card').first()
      await expect(firstCard).toHaveAttribute('data-liquid-glass-kind', 'card')
      await expect(firstCard).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(firstCard.locator(':scope > lg-panel .lg-surface__tint')).toHaveCSS('background-color', 'rgba(15, 28, 41, 0.21)')
      await expect(firstCard.locator(':scope > lg-panel .lg-surface__glass')).toHaveCSS('filter', /url\(/)
      const back = picker.locator('.modal-footer [data-action="library-back"]')
      await expect(back).toHaveAttribute('data-liquid-glass', '')
      await expect(back).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(back.locator('lg-panel .lg-surface__tint')).toHaveCSS('background-color', 'rgba(15, 28, 41, 0.1)')
      await expect(back.locator('lg-panel .lg-surface__glass')).toHaveCSS('filter', /url\(/)
      await expect(picker.locator('.track-library-toolbar > lg-panel .lg-surface__glass')).toHaveCSS('filter', /url\(/)
      await expect(picker.locator('.track-card button lg-panel, .track-card details lg-panel')).toHaveCount(0)
      expect(await picker.locator('.track-card > lg-panel').count()).toBeLessThanOrEqual(8)
      await expect(picker.locator('.modal-footer [data-action="library-back"]')).toHaveCSS('clip-path', 'none')
      const searchToggle = picker.getByRole('button', { name: 'Search circuits' })
      await expect(searchToggle).toHaveAttribute('aria-expanded', 'false')
      expect((await picker.locator('.track-library-toolbar').boundingBox()).height).toBeLessThanOrEqual(64)
      expect((await searchToggle.boundingBox()).width).toBeGreaterThanOrEqual(44)
      const cards = picker.locator('.track-card')
      await expect(cards.first()).toBeVisible()
      const bounds = await cards.evaluateAll(nodes => nodes.map(node => {
        const rect = node.getBoundingClientRect()
        const favorite = node.querySelector('.track-card-favorite')?.getBoundingClientRect()
        const overflow = node.querySelector('.track-menu-trigger')?.getBoundingClientRect()
        const preview = node.querySelector('.track-preview').getBoundingClientRect()
        const name = node.querySelector('.track-card-name').getBoundingClientRect()
        const creator = node.querySelector('.track-card-creator').getBoundingClientRect()
        return {
          card: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
          favorite: favorite && { left: favorite.left, right: favorite.right, top: favorite.top, bottom: favorite.bottom, width: favorite.width, height: favorite.height },
          overflow: overflow && { left: overflow.left, right: overflow.right, top: overflow.top, bottom: overflow.bottom, width: overflow.width, height: overflow.height },
          preview: { left: preview.left, right: preview.right, top: preview.top, bottom: preview.bottom, width: preview.width },
          name: { left: name.left, right: name.right, top: name.top, bottom: name.bottom },
          creator: { left: creator.left, right: creator.right, top: creator.top, bottom: creator.bottom },
        }
      }))
      expect(bounds.length).toBeGreaterThanOrEqual(2)
      expect(Math.abs(bounds[0].card.top - bounds[1].card.top)).toBeLessThan(2)
      expect(bounds[0].card.right).toBeLessThanOrEqual(bounds[1].card.left)
      for (const item of bounds) {
        expect(item.preview.width).toBeGreaterThan(0)
        for (const text of [item.name, item.creator]) {
          expect(text.left).toBeGreaterThanOrEqual(item.card.left)
          expect(text.right).toBeLessThanOrEqual(item.card.right)
          expect(text.bottom).toBeLessThanOrEqual(item.card.bottom)
        }
        if (viewport.width <= 700) {
          expect(item.preview.top).toBeGreaterThanOrEqual(item.favorite?.bottom ?? item.card.top)
          expect(item.name.top).toBeGreaterThanOrEqual(item.preview.bottom)
          expect(item.creator.top).toBeGreaterThanOrEqual(item.preview.bottom)
        } else {
          expect(item.preview.right).toBeLessThanOrEqual(item.name.left)
        }
        for (const control of [item.favorite, item.overflow].filter(Boolean)) {
          expect(control.width).toBeGreaterThanOrEqual(44)
          expect(control.height).toBeGreaterThanOrEqual(44)
          expect(control.left).toBeGreaterThanOrEqual(item.card.left)
          expect(control.right).toBeLessThanOrEqual(item.card.right)
          expect(control.top).toBeGreaterThanOrEqual(item.card.top)
          expect(control.bottom).toBeLessThanOrEqual(item.card.bottom)
        }
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    }
    await expect(picker.getByRole('button', { name: `Race ${longName}` })).toBeVisible()
    await picker.getByRole('button', { name: 'Search circuits' }).click()
    const search = picker.getByRole('searchbox', { name: 'Search tracks' })
    await expect(search).toBeFocused()
    await search.fill(longName)
    await expect(picker.locator('.track-card')).toHaveCount(1)
    await picker.getByRole('button', { name: 'Close search' }).click()
    await expect(search).toBeHidden()
    await expect(picker.getByRole('button', { name: 'Search circuits' })).toBeFocused()
  })
  await test.step("Scroll retention and reset", async () => {
    await page.setViewportSize({ width: 390, height: 460 })
    const body = picker.locator('.modal-body')
    await expect.poll(() => body.evaluate(node => node.scrollHeight - node.clientHeight)).toBeGreaterThan(0)
    await body.evaluate(node => { node.scrollTop = node.scrollHeight })
    const before = await body.evaluate(node => node.scrollTop)
    expect(before).toBeGreaterThan(0)

    await picker.locator('.track-card').last().locator('.track-card-favorite').click()
    await expect.poll(() => body.evaluate(node => node.scrollTop)).toBe(before)

    await picker.getByRole('button', { name: 'BACK', exact: true }).click()
    await page.getByRole('button', { name: 'Race', exact: true }).click()
    const freshPicker = page.getByRole('dialog', { name: 'Choose a track' })
    await expect(freshPicker.locator('.modal-body')).toHaveJSProperty('scrollTop', 0)
  })
})

test('the race flyover follows the selected track, car, lighting and motion preference', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const picker = await openPicker(page)
  await picker.getByRole('button', { name: 'Race Harbor Grid', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Race setup' })
  const preview = setup.locator('canvas.race-flyover')
  const overview = setup.locator('.race-flyover-overview')
  const viewToggle = setup.getByRole('button', { name: 'Show live track preview' })
  const pixel = () => preview.evaluate((canvas) => Array.from(canvas.getContext('2d').getImageData(2, 2, 1, 1).data))
  const snapshot = () => preview.evaluate((canvas) => canvas.toDataURL())
  await expect(overview).toBeVisible()
  await expect(overview).toHaveAccessibleName('Track map of Harbor Grid; green marks the start and orange marks checkpoints')
  await expect(overview.locator('.race-overview-marker.start')).toHaveCount(1)
  expect(await overview.locator('.race-overview-marker.checkpoint').count()).toBeGreaterThan(0)
  await expect(preview).toBeHidden()
  await viewToggle.click()
  await expect(overview).toBeHidden()
  await expect(preview).toBeVisible()
  await expect(preview).toHaveAccessibleName('Daytime flyover of Harbor Grid')
  await expect.poll(async () => (await pixel())[3]).toBe(255)
  const day = await pixel()
  const still = await snapshot()
  const play = setup.getByRole('button', { name: 'Play flyover' })
  await expect(play).toBeVisible()
  // The preview is a non-shrinking row in the scrollable body, even on short screens.
  const panel = setup.locator('.race-flyover-panel')
  const panelBounds = await panel.boundingBox()
  const previewBounds = await preview.boundingBox()
  const playBounds = await play.boundingBox()
  expect(panelBounds).not.toBeNull()
  expect(previewBounds).not.toBeNull()
  expect(playBounds).not.toBeNull()
  expect(panelBounds.height).toBeGreaterThanOrEqual(previewBounds.height)
  expect(playBounds.y).toBeGreaterThanOrEqual(panelBounds.y)
  expect(playBounds.y + playBounds.height).toBeLessThanOrEqual(panelBounds.y + panelBounds.height)
  await play.click()
  await expect.poll(snapshot).not.toBe(still)
  await setup.locator('[data-car="red"]').click()
  await expect(preview).toHaveAttribute('data-car', 'red')
  const speedUp = setup.getByRole('button', { name: 'Double flyover speed' })
  await expect(speedUp).toHaveText('2×')
  await speedUp.click()
  await expect(setup.getByRole('button', { name: 'Pause flyover' })).toBeVisible()
  await setup.getByRole('button', { name: 'Pause flyover' }).click()
  await expect(play).toBeVisible()
  await testInfo.attach('flyover-day', { body: await setup.screenshot(), contentType: 'image/png' })

  await setup.locator('[data-action="lighting-toggle"]').click()
  await expect(setup.locator('[data-action="lighting-toggle"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(preview).toHaveAccessibleName('Nighttime flyover of Harbor Grid')
  await expect.poll(async () => (await pixel())[1]).toBeLessThan(day[1])
  const hitTarget = await setup.locator('[data-action="lighting-toggle"]').boundingBox()
  expect(hitTarget?.height).toBeGreaterThanOrEqual(44)
  await setup.getByRole('button', { name: 'Options' }).click()
  const options = page.getByRole('dialog', { name: 'Options' })
  await expect(options.getByRole('button', { name: 'HARD', exact: true })).toBeVisible()
  await expect(options.locator('.options-tab-list > lg-panel .lg-surface__glass')).toHaveCSS('filter', /url\(/)
  await expect(options.locator('[data-action="options-done"] > lg-panel .lg-surface__glass')).toHaveCSS('filter', /url\(/)
  await expect(options.locator('[data-action="lighting-toggle"]')).toHaveCount(0)
  await options.getByRole('button', { name: 'DONE', exact: true }).click()
  await expect(overview).toBeVisible()
  await expect(preview).toBeHidden()
  await expect(preview).toHaveAttribute('aria-label', 'Nighttime flyover of Harbor Grid')
  await expect(preview).toHaveAttribute('data-car', 'red')
  await viewToggle.click()
  await expect(preview).toBeVisible()
  await expect(preview).toHaveAccessibleName('Nighttime flyover of Harbor Grid')
  await expect(preview).toHaveAttribute('data-car', 'red')
  await expect.poll(async () => (await pixel())[1]).toBeLessThan(day[1])
  await expect(play).toBeVisible()
  await testInfo.attach('flyover-night', { body: await setup.screenshot(), contentType: 'image/png' })

  await setup.getByRole('button', { name: 'Start Race', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__trackForgeQa.snapshot().race?.lighting)).toBe('night')
  await page.locator('[data-action="pause"]').click()
  await page.getByRole('dialog', { name: 'Race paused' }).getByRole('button', { name: 'OPTIONS' }).click()
  await expect(options.getByRole('button', { name: 'HARD', exact: true })).toHaveCount(0)
})

test('race setup keeps weather and lighting above the fixed action on standard mobile screens', async ({ page }, testInfo) => {
  const picker = await openPicker(page)
  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport)
    await picker.getByRole('button', { name: 'Race Harbor Grid', exact: true }).click()
    const setup = page.getByRole('dialog', { name: 'Race setup' })
    const body = setup.locator('.race-preparation-body')
    const footer = setup.locator('.modal-footer')
    const start = footer.getByRole('button', { name: 'Start Race', exact: true })
    const lighting = setup.locator('.setup-lighting-weather-row button[data-action="lighting-toggle"]')
    const weather = setup.locator('.setup-lighting-weather-row button[data-action="weather-toggle"]')
    await expect(body.locator(':scope > .race-flyover-panel').first()).toBeVisible()
    expect(await body.evaluate(node => node.firstElementChild?.matches('.race-flyover-panel'))).toBe(true)
    await expect(body.locator(':scope > .setup-race-context')).toBeVisible()
    await expect(setup.locator('.selected-race-car, .car-summary, .car-stat-meter')).toHaveCount(0)
    await expect(lighting.locator('.lighting-sky')).toHaveCSS('filter', /url\(/)
    await expect(start.locator(':scope > lg-panel .lg-surface__glass')).toHaveCSS('filter', /url\(/)
    for (const control of [lighting, weather, start]) {
      await expect(control).toBeInViewport({ ratio: 0.98 })
      const bounds = await control.boundingBox()
      expect(bounds.height).toBeGreaterThanOrEqual(44)
      expect(bounds.y).toBeGreaterThanOrEqual(0)
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height + 1)
    }
    // Validate the initial layout without scrollIntoView or tapping a control.
    await expect(body).toHaveJSProperty('scrollTop', 0)
    const layout = await setup.evaluate(dialog => {
      const body = dialog.querySelector('.race-preparation-body').getBoundingClientRect()
      const footer = dialog.querySelector('.modal-footer').getBoundingClientRect()
      const start = dialog.querySelector('[data-action="setup-start"]').getBoundingClientRect()
      const lighting = dialog.querySelector('[data-action="lighting-toggle"]').getBoundingClientRect()
      const weather = dialog.querySelector('[data-action="weather-toggle"]').getBoundingClientRect()
      return { bodyBottom: body.bottom, footerTop: footer.top, footerBottom: footer.bottom,
        startBottom: start.bottom, lightingWidth: lighting.width, weatherWidth: weather.width }
    })
    expect(layout.bodyBottom).toBeLessThanOrEqual(layout.footerTop + 1)
    expect(layout.footerBottom).toBeLessThanOrEqual(viewport.height + 1)
    expect(viewport.height - layout.startBottom).toBeLessThanOrEqual(32)
    expect(Math.abs(layout.lightingWidth - layout.weatherWidth)).toBeLessThanOrEqual(1)
    await testInfo.attach(`race-setup-${viewport.width}x${viewport.height}`, { body: await setup.screenshot(), contentType: 'image/png' })
    await setup.getByRole('button', { name: 'Back', exact: true }).click()
  }
})

test('race setup and live preview fit narrow and landscape screens', async ({ page }, testInfo) => {

  const picker = await openPicker(page)
  await test.step("Setup layout and focus", async () => {
    for (const viewport of [{ width: 320, height: 640 }, { width: 640, height: 320 }]) {
      await page.setViewportSize(viewport)
      await picker.getByRole('button', { name: 'Race Harbor Grid', exact: true }).click()
      const setup = page.getByRole('dialog', { name: 'Race setup' })
      const footer = setup.locator('.modal-footer')
      const actions = [
        setup.getByRole('button', { name: 'Back', exact: true }),
        setup.getByRole('button', { name: 'Options', exact: true }),
        footer.getByRole('button', { name: 'Start Race', exact: true }),
      ]
      for (const action of actions) {
        await expect(action).toBeVisible()
        expect((await action.boundingBox()).height).toBeGreaterThanOrEqual(44)
      }
      const layout = await setup.evaluate((dialog) => {
        const body = dialog.querySelector('.modal-body').getBoundingClientRect()
        const footer = dialog.querySelector('.modal-footer').getBoundingClientRect()
        return { bodyBottom: body.bottom, footerTop: footer.top, footerBottom: footer.bottom, height: innerHeight }
      })
      expect(layout.bodyBottom).toBeLessThanOrEqual(layout.footerTop)
      expect(layout.footerBottom).toBeLessThanOrEqual(layout.height)
      const cars = setup.locator('.car-picker .car-choice')
      await expect(cars).toHaveCount(4)
      const carBounds = await cars.evaluateAll(nodes => nodes.map(node => {
        const { x, y, width, height } = node.getBoundingClientRect()
        return { x, y, width, height }
      }))
      for (const bounds of carBounds) {
        expect(bounds.width).toBeGreaterThanOrEqual(44)
        expect(bounds.height).toBeGreaterThanOrEqual(48)
        expect(bounds.y).toBe(carBounds[0].y)
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width)
      }
      await expect(setup).toHaveCSS('background-color', 'rgba(17, 25, 35, 0.36)')
      await expect(setup.locator('[data-action="setup-start"] > lg-panel .lg-surface__glass')).toHaveCSS('filter', /url\(/)
      await expect(setup.locator('[data-action="lighting-toggle"] .lighting-sky')).toHaveCSS('filter', /url\(/)
      await expect(footer.getByRole('button')).toHaveCount(1)
      const group = setup.locator('.setup-settings-group')
      const lap = setup.locator('[data-action="laps-increase"]')
      const mode = setup.locator('[data-action="mode-cycle"]')
      await group.scrollIntoViewIfNeeded()
      await expect(group.locator(':scope > lg-panel .lg-surface__glass')).toHaveCSS('filter', /url\(/)
      await expect(lap.locator('lg-panel')).toHaveCount(0)
      await expect(mode.locator('lg-panel')).toHaveCount(0)
      // Retain the actual nodes and active lenses, not only their visual styles.
      const before = await setup.evaluateHandle(dialog => ({
        dialog, canvas: dialog.querySelector('canvas'), start: dialog.querySelector('[data-action="setup-start"] > lg-panel'),
        lap: dialog.querySelector('[data-action="laps-increase"]'), mode: dialog.querySelector('[data-action="mode-cycle"]'),
        lighting: dialog.querySelector('.lighting-sky'),
      }))
      await lap.click()
      await mode.click()
      await setup.locator('[data-action="lighting-toggle"]').click()
      expect(await setup.evaluate((dialog, nodes) => dialog === nodes.dialog && dialog.querySelector('canvas') === nodes.canvas &&
        dialog.querySelector('[data-action="setup-start"] > lg-panel') === nodes.start &&
        dialog.querySelector('[data-action="laps-increase"]') === nodes.lap &&
        dialog.querySelector('[data-action="mode-cycle"]') === nodes.mode &&
        dialog.querySelector('.lighting-sky') === nodes.lighting, before)).toBe(true)
      await before.dispose()
      await mode.click()
      await setup.locator('[data-action="laps-decrease"]').click()
      await setup.locator('[data-action="lighting-toggle"]').click()
      await expect(setup.locator('.race-flyover-panel lg-panel')).toHaveCount(0)
      await testInfo.attach(`race-setup-${viewport.width}x${viewport.height}`, { body: await setup.screenshot(), contentType: 'image/png' })
      for (const action of actions) {
        await action.focus()
        await expect(action).toBeFocused()
      }
      await actions[0].focus()
      await page.keyboard.press('Tab')
      await expect(actions[1]).toBeFocused()
      await setup.getByRole('button', { name: 'Back', exact: true }).click()
    }
  })
  await test.step("Short landscape live preview", async () => {
    await page.setViewportSize({ width: 844, height: 390 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await picker.getByRole('button', { name: 'Race Harbor Grid', exact: true }).click()
    const setup = page.getByRole('dialog', { name: 'Race setup' })
    await setup.getByRole('button', { name: 'Show live track preview' }).click()
    const preview = setup.locator('canvas.race-flyover')
    const play = setup.getByRole('button', { name: 'Play flyover' })
    const start = setup.getByRole('button', { name: 'Start Race', exact: true })
    const previewBounds = await preview.boundingBox()
    const panelBounds = await setup.locator('.race-flyover-panel').boundingBox()
    const playBounds = await play.boundingBox()
    const startBounds = await start.boundingBox()
    expect(previewBounds).not.toBeNull()
    expect(panelBounds).not.toBeNull()
    expect(playBounds).not.toBeNull()
    expect(startBounds).not.toBeNull()
    expect(previewBounds.height).toBeGreaterThanOrEqual(100)
    expect(playBounds.x).toBeGreaterThanOrEqual(panelBounds.x)
    expect(playBounds.y).toBeGreaterThanOrEqual(panelBounds.y)
    expect(playBounds.x + playBounds.width).toBeLessThanOrEqual(panelBounds.x + panelBounds.width)
    expect(playBounds.y + playBounds.height).toBeLessThanOrEqual(panelBounds.y + panelBounds.height)
    for (const bounds of [playBounds, startBounds]) {
      expect(bounds.x).toBeGreaterThanOrEqual(0)
      expect(bounds.y).toBeGreaterThanOrEqual(0)
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(844)
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(390)
      expect(bounds.height).toBeGreaterThanOrEqual(44)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await play.click()
    await start.click()
    await expect(page.locator('[data-race-countdown]')).toBeVisible()
  })
})

test('nearby entry optics and lobby car cards fit mobile', async ({ page }, testInfo) => {
  await test.step("Entry material", async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openLayoutFixture(page)
    const disposeGlass = await page.evaluateHandle(async () => {
      const { createNearbyRaceModal } = await import('/src/ui/modals/nearbyRaceModal.ts')
      const { attachMenuGlass } = await import('/src/ui/menu/menuGlass.ts')
      const noop = () => undefined
      const root = document.querySelector('#ui-root')
      const nearby = { snapshot: () => ({ phase: 'idle' }) }
      const connections = {
        choices: [
          { mode: 'android', label: 'ANDROID NEARBY', description: 'Bluetooth / Wi-Fi Direct' },
          { mode: 'lan', label: 'LOCAL WI-FI', description: 'Same Wi-Fi' },
        ],
        current: () => 'android',
        choose: () => false,
        hostAddress: () => null,
      }
      const modal = createNearbyRaceModal(nearby, {
        close: noop, chooseTrack: noop, configureCup: noop, scan: noop,
        saveTrack: noop, declineTrack: noop, connectByIp: noop, downloadDiagnostics: async () => true,
      }, connections)
      root.replaceChildren(modal)
      return attachMenuGlass(root, modal)
    })
    try {
      const dialog = page.getByRole('dialog', { name: 'Multiplayer' })
      for (const action of ['nearby-choose-track', 'nearby-host-cup', 'nearby-scan', 'nearby-back']) {
        const control = dialog.locator(`[data-action="${action}"]`)
        await expect(control).toHaveAttribute('data-liquid-glass', '')
        await expect(control).toHaveCSS('border-top-left-radius', '18px')
        await expect(control).toHaveCSS('clip-path', 'none')
        await expect(control.locator('lg-panel .lg-surface__glass')).toHaveCSS('filter', /url\(/)
        expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(44)
      }
      await expect(dialog).toHaveCSS('border-top-left-radius', '24px')
      const android = dialog.locator('[data-action="nearby-mode-android"]')
      await expect(android).toHaveAttribute('aria-pressed', 'true')
      await expect(android.locator('lg-panel')).toHaveCount(0)
      await testInfo.attach('nearby-entry-glass', { body: await dialog.screenshot(), contentType: 'image/png' })
    } finally {
      await disposeGlass.evaluate(dispose => dispose())
      await disposeGlass.dispose()
    }
  })
  await test.step("Lobby car images", async () => {
    // Render the real lobby component with a local roster; no radio or native
    // transport is needed to exercise the shared picker CSS in a browser.
    await page.evaluate(async () => {
      const { createNearbyRaceModal } = await import('/src/ui/modals/nearbyRaceModal.ts')
      const snapshot = {
        phase: 'lobby', purpose: 'race', role: 'guest', room: 'Room 7803',
        track: 'City harbor', lighting: 'day', laps: 2, localCar: 'blue',
        localReady: false, unlockPending: false, readyPending: false,
        lobbyPlayers: [
          { slot: 0, car: 'red', name: 'Host', accepted: true },
          { slot: 1, car: 'blue', name: 'Guest', accepted: false },
        ],
      }
      const noop = () => undefined
      const nearby = { snapshot: () => snapshot, localSlot: () => 1, selectLobbyCar: noop, setLobbyReady: noop }
      const lobby = createNearbyRaceModal(nearby, {
        close: noop, chooseTrack: noop, configureCup: noop, scan: noop,
        saveTrack: noop, declineTrack: noop, connectByIp: noop, downloadDiagnostics: async () => true,
      })
      document.querySelector('#ui-root').replaceChildren(lobby)
    })
    const lobby = page.getByRole('dialog', { name: 'Race Lobby' })
    const images = lobby.locator('.car-choice img.car-silhouette')
    await expect(images).toHaveCount(4)
    await expect.poll(() => images.evaluateAll(nodes => nodes.every(image => image.complete && image.naturalWidth > 0))).toBe(true)
    for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(size)
      const cards = await images.evaluateAll(nodes => nodes.map(image => {
        const card = image.closest('.car-choice').getBoundingClientRect()
        const bounds = image.getBoundingClientRect()
        return {
          contained: bounds.left >= card.left && bounds.right <= card.right &&
            bounds.top >= card.top && bounds.bottom <= card.bottom,
          imageHeight: bounds.height,
          cardHeight: card.height,
          objectFit: getComputedStyle(image).objectFit,
        }
      }))
      for (const card of cards) {
        expect(card.contained).toBe(true)
        expect(card.imageHeight).toBeGreaterThan(0)
        expect(card.cardHeight).toBeGreaterThanOrEqual(44)
        expect(card.cardHeight).toBeLessThan(100)
        expect(card.objectFit).toBe('contain')
      }
      await expect(lobby.getByRole('button', { name: 'I’M READY' })).toBeVisible()
    }
  })
})


test('Legendary paint and metallic masks follow the actual panels and preserve trim', async ({ page }) => {
  await page.route('**/vehicle-paint', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>Vehicle paint</title>',
  }))
  await page.goto('/vehicle-paint')
  const samples = await page.evaluate(async () => {
    const { loadVehicleBitmapArt, seasonalVehicleBitmap } = await import('/src/presentation/vehicleBitmapArt.ts')
    const { createPaintedVehicleBitmap } = await import('/src/presentation/vehiclePaintArt.ts')
    await loadVehicleBitmapArt()
    function inspect(skin, paint, panel, details) {
      const { bitmap, car } = seasonalVehicleBitmap(skin)
      const source = document.createElement('canvas')
      source.width = bitmap.naturalWidth
      source.height = bitmap.naturalHeight
      source.getContext('2d').drawImage(bitmap, 0, 0)
      let mask
      const painted = createPaintedVehicleBitmap(bitmap, { car, paint, skin, finish: 'metallic' }, { onMetallicMask: canvas => { mask = canvas } })
      const pixel = (canvas, [x, y]) => [...canvas.getContext('2d').getImageData(x, y, 1, 1).data]
      return {
        paint: pixel(painted, panel), coverage: pixel(mask, panel)[3],
        preserved: details.every(point => {
          const result = pixel(painted, point)
          return pixel(mask, point)[3] === 0 && pixel(source, point).every((channel, i) => result[i] === channel)
        }),
      }
    }
    return {
      // Hood, then leather seat, strap, tire and transparent corner.
      vintage: inspect('yellow:vintage', 'blue', [564, 144], [[234, 165], [615, 120], [138, 18], [0, 0]]),
      // Hood, then lightning decal, windshield, tread and transparent corner.
      monster: inspect('green:monster-truck', 'yellow', [625, 307], [[262, 306], [464, 305], [183, 76], [0, 0]]),
    }
  })
  expect(samples.vintage).toMatchObject({ coverage: 255, preserved: true })
  expect(samples.monster).toMatchObject({ coverage: 255, preserved: true })
  const [red, green, blue, alpha] = samples.vintage.paint
  expect(blue).toBeGreaterThan(green)
  expect(green).toBeGreaterThan(red)
  expect(alpha).toBe(255)
  const [truckRed, truckGreen, truckBlue] = samples.monster.paint
  expect(truckRed).toBeGreaterThan(truckGreen)
  expect(truckGreen).toBeGreaterThan(truckBlue)
})
