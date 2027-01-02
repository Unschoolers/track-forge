import { expect, test } from '@playwright/test'
import { enterTrackForge } from '../enter-game.mjs'
import { seedOwnedTrack } from './owned-track.mjs'
import { contact, releaseTouches, touch } from './touch.mjs'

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
      await options.locator('[data-action="controlSize-custom"]').click()
      const preview = page.locator('.touch-layout-preview[data-positioned]')
      const map = preview.locator('.touch-layout-minimap')
      await expect(map.locator('lg-panel .lg-surface__glass')).toHaveCSS('filter', /url\(/)
      const area = await preview.boundingBox()
      const marker = await map.boundingBox()
      expect(marker.y).toBeCloseTo(area.y, 0)
      const left = viewport.width < viewport.height ? area.x : area.x + area.width - marker.width
      expect(marker.x).toBeCloseTo(left, 0)
      await page.locator('[data-action="cancel-touch-layout"]').click()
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

test('responsive Home keeps identity, social actions, dialogue and notifications clear', async ({ page }, testInfo) => {
  // Render the real component without depending on an active season or a signed-in account.
  await openLayoutFixture(page)
  await page.evaluate(async () => {
    const { createHomeScreen } = await import('/src/ui/screens/homeScreen.ts')
    const { attachMenuGlass } = await import('/src/ui/menu/menuGlass.ts')
    const { showHomeDialogue } = await import('/src/ui/screens/homeDialogue.ts')
    const { HomeConversation } = await import('/src/application/racerReply.ts')
    const { composeExchange } = await import('/src/domain/dialogue/conversation.ts')
    const { newQuestLedger } = await import('/src/domain/progression/quests.ts')
    const { createQuestToast } = await import('/src/ui/toast.ts')
    const { titleArtworkByCar } = await import('/src/ui/components/titlePresentation.ts')
    const { menuState } = await import('/qa/visual/menus/fixtures.ts')
    const noop = () => undefined
    const base = menuState()
    const screen = createHomeScreen({
      ...base, preferences: { ...base.preferences, displayName: 'JulienQC' }, raceAgainTrackName: 'Harbor Grid',
      career: { owner: 'preview', readOnly: false, error: null, progress: {
        totalXp: 43550, claimedLevels: Array.from({ length: 19 }, (_, index) => index + 1), mastery: {},
      } },
      quests: { ledger: newQuestLedger(Date.now()), error: null, source: 'cloud', profileAvatarId: 'blue:s1-legendary',
        ownedOutfits: ['blue:s1-legendary'], equippedOutfits: { blue: 'blue:s1-legendary' } },
    }, {
      profile: () => { screen.dataset.lastIdentityAction = 'profile' }, career: () => { screen.dataset.lastIdentityAction = 'career' },
      inbox: noop, unreadInbox: 2, friends: noop, pendingFriends: 3, options: noop, forgePass: noop,
      bindArcade: update => update(3, async () => undefined),
      race: noop, raceAgain: noop, cup: noop, nearby: noop, edit: noop, garage: noop, collection: noop, quests: noop, shop: noop,
    })
    const root = document.querySelector('#ui-root')
    root.style.setProperty('--session-artwork-image', `url("${titleArtworkByCar.blue}")`)
    const notices = document.createElement('div')
    notices.className = 'toast-stack'
    notices.append(createQuestToast(2, noop))
    root.append(screen, notices)
    attachMenuGlass(root, screen)
    await document.fonts.ready
    const image = screen.querySelector('.home-racer-avatar')
    await Promise.all([image.decode(), screen.querySelector('.racer-portrait img').decode()])
    const exchange = composeExchange({ voice: 'bold', topic: 'racing' }, [], () => 0)
    const chat = new HomeConversation(exchange, () => true, () => true)
    showHomeDialogue(screen, chat, image, new AbortController().signal)
  })
  const pass = page.locator('.pass-shortcut')
  await expect(pass).toHaveAttribute('data-liquid-glass', '')
  const profile = page.locator('[data-action="profile"]')
  const career = page.locator('[data-action="open-career"]')
  const portrait = profile.locator('.racer-portrait')
  const identity = page.locator('.home-identity')
  const reward = career.locator('svg.home-identity-claim')
  const friends = page.getByRole('button', { name: 'Friends · 3 requests' })
  const toast = page.locator('.toast')
  const balloon = page.locator('.driver-balloon')
  await expect(balloon).toBeVisible()
  await expect(balloon).toHaveCSS('text-transform', 'none')
  await expect(career).toHaveAttribute('data-liquid-glass', '')
  await expect(page.locator('.home-identity > lg-panel')).toHaveCount(0)
  await expect(portrait).toHaveAttribute('data-rarity', 'Legendary')
  await expect(profile).toHaveAccessibleName('Profile · JulienQC')
  await expect(career).toHaveAccessibleName('Career, level 21, 2 unclaimed rewards')
  await expect(reward).toBeVisible()
  const progress = career.locator('[role="progressbar"]')
  expect(await progress.getAttribute('aria-valuenow')).toBe('1550')
  expect(await progress.getAttribute('aria-valuemax')).toBe('3100')
  await expect(page.getByRole('button', { name: 'Arcade', exact: true })).toBeVisible()
  // Check the computed glyphs, not just their CSS source bytes.
  expect(await toast.locator('.toast-dismiss').evaluate(node => getComputedStyle(node, '::after').content)).toBe('"\u00d7"')
  expect(await pass.locator('.reward-progress-count').evaluate(node => getComputedStyle(node, '::after').content)).toBe('"\u203a"')
  for (const viewport of [{ width: 320, height: 740 }, { width: 390, height: 844 }, { width: 640, height: 320 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport)
    await expect(friends).toBeInViewport({ ratio: 1 })
    await expect(page.locator('.home-navigation')).toBeInViewport({ ratio: 1 })
    const profileBounds = await profile.boundingBox()
    const careerBounds = await career.boundingBox()
    const toastBounds = await toast.boundingBox()
    const passBounds = await pass.boundingBox()
    const words = await balloon.evaluate(node => parseFloat(getComputedStyle(node).fontSize))
    expect(words).toBeLessThanOrEqual(16)
    expect(words).toBeGreaterThanOrEqual(13)
    expect(profileBounds.y + profileBounds.height).toBeLessThanOrEqual(careerBounds.y)
    for (const target of [profileBounds, careerBounds]) {
      expect(target.height).toBeGreaterThanOrEqual(44)
      expect(target.width).toBeGreaterThanOrEqual(44)
    }
    await expect(profile).toBeInViewport({ ratio: 1 })
    await expect(career).toBeInViewport({ ratio: 1 })
    await expect(portrait).toBeInViewport({ ratio: 1 })
    const avatar = await portrait.boundingBox()
    const name = await profile.locator('.home-identity-name').boundingBox()
    const level = await career.locator('.home-identity-level').boundingBox()
    expect(avatar.x + avatar.width).toBeLessThan(careerBounds.x)
    expect(name.x).toBeCloseTo(careerBounds.x, 0)
    const lens = await career.locator(':scope > lg-panel').boundingBox()
    expect(lens.height).toBeLessThan(careerBounds.height)
    expect(avatar.y).toBeLessThanOrEqual(name.y + name.height / 2)
    expect(avatar.y + avatar.height).toBeGreaterThanOrEqual(level.y + level.height / 2)
    const progressBounds = await progress.boundingBox()
    const fill = await progress.locator('.career-progress-fill').boundingBox()
    expect(fill.width).toBeGreaterThan(0)
    expect(fill.width).toBeLessThan(progressBounds.width)
    for (const badge of [page.locator('.inbox-badge'), page.locator('.friends-request-badge')]) {
      await expect(badge).toBeInViewport({ ratio: 1 })
      expect((await badge.boundingBox()).height).toBeLessThanOrEqual(17)
    }
    await expect(reward).toBeInViewport({ ratio: 1 })
    expect((await friends.boundingBox()).width).toBeGreaterThanOrEqual(44)
    if (viewport.width < viewport.height) {
      expect(toastBounds.y).toBeGreaterThanOrEqual(passBounds.y + passBounds.height - 1)
    } else {
      const headerBounds = await page.locator('.tf-menu-header').boundingBox()
      expect(toastBounds.x).toBeGreaterThanOrEqual(headerBounds.x + headerBounds.width)
    }
    if (viewport.width === 640 && viewport.height === 320) {
      await expect(balloon).toBeInViewport({ ratio: 1 })
      // ResizeObserver may reposition the greeting: measure the text and both
      // independently interactive surfaces together in the same browser frame.
      await expect.poll(() => balloon.evaluate(node => {
        const bounds = node.getBoundingClientRect()
        const notice = document.querySelector('.toast').getBoundingClientRect()
        const line = node.querySelector('.driver-line')
        const greeting = line.getBoundingClientRect()
        const text = node.querySelector('.driver-words')
        return {
          noOverlap: bounds.right <= notice.left || notice.right <= bounds.left ||
            bounds.bottom <= notice.top || notice.bottom <= bounds.top,
          noClipping: line.scrollWidth <= line.clientWidth + 1 && line.scrollHeight <= line.clientHeight + 1 &&
            text.scrollHeight <= text.clientHeight + 1 && text.scrollWidth <= text.clientWidth + 1,
          textContained: greeting.left >= bounds.left && greeting.right <= bounds.right &&
            greeting.top >= bounds.top && greeting.bottom <= bounds.bottom,
        }
      })).toEqual({ noOverlap: true, noClipping: true, textContained: true })
    }
    await testInfo.attach(`home-clarity-${viewport.width}x${viewport.height}`, { body: await page.screenshot(), contentType: 'image/png' })
    if (viewport.width < viewport.height) continue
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

  for (const width of [896, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(career).toBeInViewport({ ratio: 1 })
    await expect(friends).toBeInViewport({ ratio: 1 })
    const notice = await toast.boundingBox()
    const player = await identity.boundingBox()
    const utilities = await page.locator('.home-header-actions').boundingBox()
    expect(notice.x).toBeGreaterThan(player.x + player.width)
    expect(notice.x + notice.width).toBeLessThan(utilities.x)
    expect(notice.y + notice.height).toBeLessThan((await pass.boundingBox()).y)
    await expect.poll(async () => (await balloon.boundingBox()).y).toBeGreaterThan(notice.y + notice.height)
    await testInfo.attach(`home-clarity-${width}x800`, { body: await page.screenshot(), contentType: 'image/png' })
  }

  // Exercise the visible lower half of the portrait, beyond the name row's
  // button box, then the separate Career action using real pointer input.
  await page.setViewportSize({ width: 640, height: 320 })
  const avatar = await portrait.boundingBox()
  const screen = page.locator('.home-screen')
  await page.mouse.click(avatar.x + avatar.width / 2, avatar.y + avatar.height * .75)
  await expect(screen).toHaveAttribute('data-last-identity-action', 'profile')
  await career.click()
  await expect(screen).toHaveAttribute('data-last-identity-action', 'career')

  // Stress the same layout after capturing the ordinary four screenshots.
  await page.setViewportSize({ width: 320, height: 740 })
  await page.evaluate(async () => {
    const { updateHomeBadges } = await import('/src/ui/screens/homeScreen.ts')
    document.querySelector('.home-identity-name strong').textContent = 'WWWWWWWWWWWWWWWWWWWWWWWW'
    updateHomeBadges(document.querySelector('.home-screen'), 8, 8)
  })
  await expect(page.getByRole('button', { name: 'Friends · 8+ requests' })).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('button', { name: 'Inbox · 8+ unread' })).toBeInViewport({ ratio: 1 })
  await expect(profile).toBeInViewport({ ratio: 1 })
  await expect(portrait).toBeInViewport({ ratio: 1 })
  await expect(career).toBeInViewport({ ratio: 1 })
  await expect(reward).toBeInViewport({ ratio: 1 })
  const name = await profile.locator('.home-identity-name strong').boundingBox()
  const box = await identity.boundingBox()
  expect(name.x + name.width).toBeLessThanOrEqual(box.x + box.width)
})

test('track library keeps its layout, cards and scroll across filters', async ({ page }) => {

  const longName = 'A Long Track Title at Max Length'
  expect(longName).toHaveLength(32)
  await seedOwnedTrack(page, 'cityscape', longName)
  const picker = await openPicker(page)
  await test.step("Full-screen filtering", async () => {
    const all = picker.getByRole('button', { name: 'All tracks', exact: true })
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
        await picker.getByRole('button', { name: 'Open search' }).click()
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
  await test.step('Use additional columns as room becomes available', async () => {
    const cards = picker.locator('.track-card')
    const layouts = [
      [390, 844, 2], [844, 390, 3], [820, 1180, 3], [1180, 820, 4], [1440, 900, 5],
    ]
    for (const [width, height, columns] of layouts) {
      await page.setViewportSize({ width, height })
      const count = await cards.evaluateAll(nodes => {
        const first = nodes[0].getBoundingClientRect().top
        return nodes.filter(node => Math.abs(node.getBoundingClientRect().top - first) < 1).length
      })
      expect(count, `${width}×${height}`).toBe(columns)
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
      const searchToggle = picker.getByRole('button', { name: 'Open search' })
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
    await picker.getByRole('button', { name: 'Open search' }).click()
    const search = picker.getByRole('searchbox', { name: 'Search tracks' })
    await expect(search).toBeFocused()
    await search.fill(longName)
    await expect(picker.locator('.track-card')).toHaveCount(1)
    await picker.getByRole('button', { name: 'Close search' }).click()
    await expect(search).toBeHidden()
    await expect(picker.getByRole('button', { name: 'Open search' })).toBeFocused()
  })
  await test.step("Scroll retention and reset", async () => {
    await page.setViewportSize({ width: 390, height: 460 })
    const body = picker.locator('.modal-body')
    await expect.poll(() => body.evaluate(node => node.scrollHeight - node.clientHeight)).toBeGreaterThan(0)
    await body.evaluate(node => { node.scrollTop = node.scrollHeight })
    const before = await body.evaluate(node => node.scrollTop)
    expect(before).toBeGreaterThan(0)

    await picker.locator('.track-card-favorite').last().click()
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
    await expect(body.locator(':scope > .race-flyover-panel > .setup-race-context')).toBeVisible()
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

// A tall course with fully populated mastery, equipped paints and personal ghost
// uses the real modal, route geometry, map, controls and glass in Chromium.
async function mountTallRaceSetup(page) {
  await openLayoutFixture(page)
  return page.evaluateHandle(async () => {
    const { createStarterTrack } = await import('/src/domain/track/starterTrack.ts')
    const { loadVehicleBitmapArt } = await import('/src/presentation/vehicleBitmapArt.ts')
    await loadVehicleBitmapArt()
    const { buildTrackGeometry } = await import('/src/domain/track/trackGeometry.ts')
    const { DEFAULT_PLAYER_BUILDS, createPlayerBuilds } = await import('/src/domain/race/playerStatAllocation.ts')
    const { courseIdentity } = await import('/src/application/race/raceRecords.ts')
    const { createRaceFlyover } = await import('/src/ui/components/raceFlyover.ts')
    const { createRaceSetupModal, createRaceSetupActions } = await import('/src/ui/modals/raceSetupModal.ts')
    const { attachMenuGlass } = await import('/src/ui/menu/menuGlass.ts')
    const starter = createStarterTrack('qa-tall-course', 1)
    const track = {
      ...starter, name: 'Tall QA Circuit', environmentId: 'kids-room',
      points: starter.points.map(point => ({ ...point, x: point.x * 2, y: point.y * 4, surface: 'street' })),
      recoveryCheckpoints: [0.11, 0.24, 0.38, 0.51, 0.66, 0.77, 0.91],
      trees: [],
    }
    const flyover = createRaceFlyover(track, buildTrackGeometry(track), 'blue', {
      lighting: 'day', ghost: false, playback: { elapsedSeconds: 0 },
    })
    const career = { owner: 'qa-driver', readOnly: false, error: null, progress: {
      totalXp: 865, mastery: { [courseIdentity(track)]: {
        winningCars: ['blue', 'red', 'green', 'yellow'], hardWin: true, cleanFinish: true, beatPersonalGhost: false,
      } },
    } }
    const state = {
      mode: 'home', overlay: { type: 'race-setup' }, currentTrack: track, career,
      preferences: { car: 'blue', difficulty: 'hard', raceLaps: 1, raceMode: 'normal',
        playerBuilds: createPlayerBuilds({
          ...DEFAULT_PLAYER_BUILDS,
          blue: { speed: 8, acceleration: 5, handling: 4, braking: 3, offroad: 5 },
          red: { speed: 6, acceleration: 7, handling: 5, braking: 4, offroad: 3 },
        }),
      },
      raceShopAppearances: {
        blue: { car: 'blue', paint: 'silver', finish: 'matte' },
        red: { car: 'red', paint: 'rose', finish: 'metallic' },
        green: { car: 'green', paint: 'teal', finish: 'matte' },
        yellow: { car: 'yellow', paint: 'blue', finish: 'matte' },
      },
    }
    const noop = () => undefined
    const modal = createRaceSetupModal(state, createRaceSetupActions(noop, noop, true), 46.472, {
      flyover: flyover.element, availableSetups: [{ car: 'blue', laps: 1 }],
    })
    const root = document.querySelector('#ui-root')
    root.append(modal)
    const disposeGlass = attachMenuGlass(root, modal)
    await document.fonts.ready
    return () => { disposeGlass(); flyover.destroy() }
  })
}

async function assertFittedRoute(overview) {
  // SVG geometry bounds alone would miss an ancestor clipping the map.
  const fit = await overview.evaluate(svg => {
    const rect = svg.getBoundingClientRect()
    const panel = svg.closest('.race-flyover-panel').getBoundingClientRect()
    const shell = svg.closest('.race-overview-shell').getBoundingClientRect()
    const shapes = [...svg.querySelectorAll('path, circle')].map(node => node.getBoundingClientRect())
    const left = Math.min(...shapes.map(shape => shape.left))
    const right = Math.max(...shapes.map(shape => shape.right))
    const top = Math.min(...shapes.map(shape => shape.top))
    const bottom = Math.max(...shapes.map(shape => shape.bottom))
    const dialog = svg.closest('.modal-card')
    const overlays = [...dialog.querySelectorAll('.setup-race-context, .map-mastery, .race-flyover-toolbar')]
      .filter(node => node.getClientRects().length > 0)
      .map(node => node.getBoundingClientRect())
    return {
      height: bottom - top, width: right - left,
      contained: [rect, panel, shell].every(bounds =>
        left >= bounds.left + 1 && right <= bounds.right - 1 && top >= bounds.top + 1 && bottom <= bounds.bottom - 1),
      unobstructed: overlays.every(bounds =>
        right <= bounds.left + 1 || left >= bounds.right - 1 || bottom <= bounds.top + 1 || top >= bounds.bottom - 1),
    }
  })
  expect(fit.height).toBeGreaterThan(15)
  expect(fit.height).toBeGreaterThan(fit.width * 2)
  expect(fit.contained).toBe(true)
  expect(fit.unobstructed).toBe(true)
}

async function cameraState(overview) {
  return overview.evaluate(svg => {
    const { x, y, width, height } = svg.viewBox.baseVal
    const transform = svg.getScreenCTM()
    return { x, y, width, height, scale: Math.hypot(transform.a, transform.b) }
  })
}

test('real tall race map fits mastery and ghost state, pans and zooms with touch and mouse', async ({ page, context }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const dispose = await mountTallRaceSetup(page)
  try {
    const setup = page.getByRole('dialog', { name: 'Race setup' })
    const overview = setup.locator('svg.race-flyover-overview')
    const fitMap = setup.getByRole('button', { name: 'Fit map', exact: true })
    await expect(setup.locator('.map-mastery')).toContainText('TRACK MASTERY · 4/5')
    await expect(setup.locator('.mastery-next-goal')).toBeVisible()
    await expect(setup.locator('.mastery-next-goal')).toHaveText('Next challenge: Beat your personal ghost')
    await expect(setup.locator('[data-car="blue"] .setup-ghost-indicator')).toBeVisible()
    await expect(setup.locator('[data-race-laps] .setup-ghost-indicator')).toBeVisible()
    const paintLabels = setup.locator('.car-choice-paint')
    await expect(paintLabels).toHaveCount(4)
    for (const label of await paintLabels.all()) await expect(label).toBeHidden()
    const red = setup.locator('[data-car="red"]')
    await expect(red).toHaveAttribute('aria-label', 'Muscle car, Rose paint, Metallic')
    await expect(red.locator('.car-silhouette')).toHaveAttribute('data-paint', 'rose')
    await expect(red.locator('.car-silhouette')).toHaveAttribute('data-finish', 'metallic')
    await expect(setup.locator('.car-choice-tuning')).toHaveCount(4)
    const pointSets = { blue: [8, 5, 4, 3, 5], red: [6, 7, 5, 4, 3], green: [5, 5, 5, 5, 5], yellow: [5, 5, 5, 5, 5] }
    for (const [car, points] of Object.entries(pointSets)) {
      const tuning = setup.locator(`[data-car="${car}"] .car-choice-tuning`)
      await expect(tuning).toBeVisible()
      await expect(tuning).toHaveAttribute('aria-hidden', 'true')
      await expect(tuning.locator('.car-tuning-letter')).toHaveText(['T', 'A', 'H', 'B', 'O'])
      expect(await tuning.locator('.car-tuning-stat').evaluateAll(nodes =>
        nodes.map(node => [node.dataset.attribute, Number(node.dataset.points)]))).toEqual(
        ['speed', 'acceleration', 'handling', 'braking', 'offroad'].map((attribute, index) => [attribute, points[index]]))
      expect(await tuning.locator('.car-tuning-fill').evaluateAll(nodes =>
        nodes.map(node => node.style.getPropertyValue('--tuning-fill').trim()))).toEqual(points.map(point => `${point * 10}%`))
    }
    await expect(red).toHaveAttribute('aria-description', /Top speed: 6 of 10 points.*Acceleration: 7 of 10 points/)
    const images = setup.locator('.car-choice img.car-silhouette')
    await expect(images).toHaveCount(4)
    await expect.poll(() => images.evaluateAll(nodes =>
      nodes.every(image => image.src.startsWith('data:image/png') && image.complete && image.naturalWidth > 0))).toBe(true)
    await expect(setup.getByText(/Ghost available:|Best ghost:|Ghost Race is you against your replay/)).toHaveCount(0)
    await expect(overview.locator('.race-overview-marker.start')).toHaveCount(1)
    await expect(overview.locator('.race-overview-marker.checkpoint')).toHaveCount(7)
    const initialView = await overview.getAttribute('viewBox')
    await test.step('Give the fitted map usable height on tablets and desktop', async () => {
      for (const viewport of [{ width: 820, height: 1180 }, { width: 1180, height: 820 }, { width: 1440, height: 900 }]) {
        await page.setViewportSize(viewport)
        await assertFittedRoute(overview)
        expect((await overview.boundingBox()).height).toBeGreaterThan(viewport.height / 4)
        await expect(setup.locator('[data-action="setup-start"]')).toBeInViewport()
      }
    })
    for (const viewport of [{ width: 320, height: 640 }, { width: 640, height: 320 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(viewport)
      await expect(overview).toHaveAttribute('viewBox', initialView)
      await assertFittedRoute(overview)
      if (viewport.width >= 390 && viewport.height >= 390) {
        await expect(setup.locator('.race-flyover-panel')).toBeInViewport({ ratio: .98 })
        await expect(setup.locator('[data-action="weather-toggle"]')).toBeInViewport({ ratio: .98 })
        await expect(setup.locator('[data-action="lighting-toggle"]')).toBeInViewport({ ratio: .98 })
        await expect(setup.locator('.race-preparation-body')).toHaveJSProperty('scrollTop', 0)
      }
      await testInfo.attach(`tall-race-map-${viewport.width}x${viewport.height}`, { body: await setup.screenshot(), contentType: 'image/png' })
    }

    await test.step('mouse wheel and drag in landscape', async () => {
      const initial = await cameraState(overview)
      const map = await overview.boundingBox()
      const x = map.x + map.width / 2
      const y = map.y + map.height / 2
      await page.mouse.move(x, y)
      await page.mouse.wheel(0, -300)
      await expect.poll(async () => (await cameraState(overview)).scale).toBeGreaterThan(initial.scale)
      const zoomed = await cameraState(overview)
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x, y + Math.min(30, map.height / 4), { steps: 4 })
      await page.mouse.up()
      await expect.poll(async () => (await cameraState(overview)).y).not.toBeCloseTo(zoomed.y, 3)
      await fitMap.click()
      await expect(overview).toHaveAttribute('viewBox', initialView)
      await assertFittedRoute(overview)
    })

    await test.step('touch pinch and drag in portrait', async () => {
      await page.setViewportSize({ width: 390, height: 844 })
      // Allow the resized grid and its ResizeObserver to settle before input.
      await expect.poll(async () => (await overview.boundingBox())?.height ?? 0).toBeGreaterThan(150)
      await overview.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      await expect(overview).toHaveAttribute('viewBox', initialView)
      await expect(fitMap).toBeDisabled()
      const map = await overview.boundingBox()
      const x = map.x + map.width / 2
      const y = map.y + map.height / 2
      const initial = await cameraState(overview)
      const cdp = await context.newCDPSession(page)
      try {
        await touch(cdp, 'touchStart', [contact(1, x - 20, y), contact(2, x + 20, y)])
        try {
          await touch(cdp, 'touchMove', [contact(1, x - 60, y), contact(2, x + 60, y)])
        } finally {
          await releaseTouches(cdp)
        }
        await expect(overview).not.toHaveAttribute('viewBox', initialView)
        await expect(fitMap).toBeEnabled()
        await expect.poll(async () => (await cameraState(overview)).scale).toBeGreaterThan(initial.scale)
        const pinched = await cameraState(overview)
        await touch(cdp, 'touchStart', [contact(1, x, y)])
        try {
          await touch(cdp, 'touchMove', [contact(1, x, y + Math.min(35, map.height / 4))])
        } finally {
          await releaseTouches(cdp)
        }
        await expect.poll(async () => (await cameraState(overview)).y).not.toBeCloseTo(pinched.y, 3)
        await expect(setup.locator('.race-preparation-body')).toHaveJSProperty('scrollTop', 0)
        // Rotating while zoomed restores the fitted map rather than cropping it.
        await page.setViewportSize({ width: 844, height: 390 })
        await expect(overview).toHaveAttribute('viewBox', initialView)
        await assertFittedRoute(overview)
      } finally {
        await cdp.detach()
      }
    })
    await expect(setup.getByRole('button', { name: 'Show live track preview' })).toBeVisible()
    await expect(setup.getByRole('button', { name: 'Start Race', exact: true })).toBeVisible()
    await expect(setup.locator('[data-action="weather-toggle"]')).toBeInViewport({ ratio: 0.98 })
    await expect(setup.locator('[data-action="lighting-toggle"]')).toBeInViewport({ ratio: 0.98 })
  } finally {
    await dispose.evaluate(cleanup => cleanup())
    await dispose.dispose()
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
