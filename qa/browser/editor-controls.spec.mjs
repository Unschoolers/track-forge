import { expect, test } from '@playwright/test'
import { readSavedTracks } from './saved-tracks.mjs'
import { enterTrackForge, openTrackCreator } from '../enter-game.mjs'
import { selectRaceLighting } from './race-lighting.mjs'
import { EDITOR_FIXTURE_NAME, seedEditorFixture } from './editor-fixture.mjs'
import { contact, releaseTouches, touch } from './touch.mjs'

// CSS layout and editing/persistence contracts use logical coordinates. High-DPI canvas and touch coverage remains in large-track-zoom and mobile.
test.use({ deviceScaleFactor: 1 })

function intersects(a, b) {
  return a.left < b.right - 1 && a.right > b.left + 1
    && a.top < b.bottom - 1 && a.bottom > b.top + 1
}

async function assertResponsiveEditorControls(page, tool) {
  for (const [width, height] of [[320, 568], [844, 390], [390, 720]]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await assertClearEditorControls(page, `${tool} ${width}x${height}`)
  }
}

async function assertClearEditorControls(page, tool) {
  const geometry = await page.evaluate(() => {
    const bounds = selector => {
      const element = document.querySelector(selector)
      if (!element) throw new Error(`Missing editor control: ${selector}`)
      const rect = element.getBoundingClientRect()
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
    }
    return {
      dock: bounds('.editor-context-dock'),
      appearances: [...document.querySelectorAll('.scenery-variants button, .scenery-facing button, .scenery-copy button')].map(el => {
        const { left, top, right, bottom } = el.getBoundingClientRect()
        return { left, top, right, bottom }
      }),
      actions: bounds('.editor-actions'),
      leftRail: bounds('.tool-rail'),
      rightRail: bounds('.history-actions'),
      status: bounds('.status-pill'),
      buttons: [...document.querySelectorAll('.editor-actions button')].map(el => {
        const r = el.getBoundingClientRect()
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
      }),
    }
  })
  for (const [name, region] of Object.entries(geometry)) {
    if (name === 'buttons' || name === 'appearances') continue
    expect(intersects(region, geometry.actions), `${tool}: ${name} overlaps editor actions`).toBe(name === 'actions')
  }
  expect(geometry.actions.bottom).toBeLessThanOrEqual(geometry.dock.top + 1)
  expect(intersects(geometry.status, geometry.leftRail), `${tool}: status overlaps tool rail`).toBe(false)
  expect(intersects(geometry.status, geometry.rightRail), `${tool}: status overlaps history rail`).toBe(false)
  for (const control of geometry.appearances) {
    expect(control.right - control.left, tool).toBeGreaterThanOrEqual(43)
    expect(control.bottom - control.top, tool).toBeGreaterThanOrEqual(43)
    expect(control.left, tool).toBeGreaterThanOrEqual(geometry.dock.left)
    expect(control.right, tool).toBeLessThanOrEqual(geometry.dock.right)
  }
  expect(geometry.buttons).toHaveLength(5)
  for (const button of geometry.buttons) {
    expect(button.right - button.left).toBeGreaterThanOrEqual(43)
    expect(button.bottom - button.top).toBeGreaterThanOrEqual(43)
  }
  for (let i = 0; i < geometry.buttons.length; i++) {
    for (let j = i + 1; j < geometry.buttons.length; j++) {
      expect(intersects(geometry.buttons[i], geometry.buttons[j])).toBe(false)
    }
  }
}

async function assertTextureDockTouch(page, context, testInfo) {
  const editor = page.locator('[data-screen="editor"]')
  await editor.locator('summary.editor-toolbox-summary').tap()
  await editor.getByRole('button', { name: 'Paint ground textures' }).tap()
  const dock = editor.locator('.editor-context-dock')
  const slider = dock.getByRole('slider', { name: 'Brush opacity' })
  const original = await page.evaluate(() => window.__trackForgeQa.snapshot().editor)
  const pointer = await context.newCDPSession(page)
  try {
    for (const [width, height] of [[320, 568], [844, 390]]) {
      await page.setViewportSize({ width, height })
      await expect(dock).toBeVisible()
      // Check the panel padding, not just the already-interactive buttons.
      const bounds = await dock.boundingBox()
      const padding = { x: bounds.x + bounds.width / 2, y: bounds.y + 3 }
      expect(await dock.evaluate((element, point) =>
        element.contains(document.elementFromPoint(point.x, point.y)), padding)).toBe(true)
      await page.touchscreen.tap(padding.x, padding.y)
      // Reset the native range with a touch, then drag its thumb left.
      const range = await slider.boundingBox()
      const right = contact(1, range.x + range.width - 8, range.y + range.height / 2)
      const middle = contact(1, range.x + range.width * .45, right.y)
      await page.touchscreen.tap(right.x, right.y)
      await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThanOrEqual(90)
      await touch(pointer, 'touchStart', [right])
      await touch(pointer, 'touchMove', [middle])
      await releaseTouches(pointer)
      await expect.poll(async () => Number(await slider.inputValue())).toBeLessThan(70)
      await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(20)
      const value = await slider.inputValue()
      await expect(dock.locator('.texture-opacity span')).toHaveText(`${value}%`)
      expect(await page.evaluate(() => window.__trackForgeQa.snapshot().editor)).toEqual(original)
      await testInfo.attach(`texture-opacity-${width}x${height}`, { body: await page.screenshot(), contentType: 'image/png' })
    }
  } finally {
    await pointer.detach()
    await page.setViewportSize({ width: 390, height: 720 })
  }
}

test('mobile editor controls have vector icons, visible save and no overlapping dock', async ({ page, context }, testInfo) => {
  test.setTimeout(60_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await seedEditorFixture(page)
  {
    const width = 390
    await page.setViewportSize({ width, height: 720 })
    await page.goto('/?qa')
    await enterTrackForge(page)
    await openTrackCreator(page)
    await page.getByRole('button', { name: `Edit ${EDITOR_FIXTURE_NAME}`, exact: true }).click()

    const editor = page.locator('[data-screen="editor"]')
    await expect(editor).toBeVisible()
    const save = editor.getByRole('button', { name: 'Save track' })
    await expect(save.locator('svg.editor-icon')).toBeVisible()
    await expect(editor.locator('.editor-context-dock')).toHaveAttribute('data-layout', 'one-row')
    await assertResponsiveEditorControls(page, 'road')
    if (width === 390) {
      // Assert the real compositing filter, not a rounded painted fallback.
      await expect(save).toHaveCSS('backdrop-filter', /url\(/)
      const drive = editor.locator('[data-action="editor-test-drive"]')
      await expect(drive).toHaveCSS('backdrop-filter', /url\(/)
      // The first frame back from driving must not tween from the opaque button fill.
      await expect(drive).not.toHaveCSS('transition-property', /background|all/)
      await expect(editor.locator('.editor-context-dock')).toHaveCSS('backdrop-filter', /url\(/)
      await expect(editor.locator('.editor-context-dock button').first()).toHaveCSS('backdrop-filter', 'none')
    }

    // The toolbar must remain clickable, not just visually present.
    await editor.locator('summary.editor-view-summary').click()
    const grid = editor.getByRole('button', { name: 'Toggle grid' })
    await grid.click()
    // A state update recreates the editor screen and collapses the View menu.
    // Select by action so the assertion can inspect the now-hidden active control.
    await expect(editor.locator('[data-action="toggle-grid"]')).toHaveClass(/active/)
    await save.click()
    await test.step('Texture dock shields canvas and accepts mobile opacity drags', () => assertTextureDockTouch(page, context, testInfo))

    await editor.locator('summary.editor-toolbox-summary').click()
    if (width === 390) {
      await expect(editor.locator('.editor-toolbox-items')).toHaveCSS('backdrop-filter', /url\(/)
      await expect(editor.locator('.editor-toolbox-items button').first()).toHaveCSS('backdrop-filter', 'none')
    }
    await editor.getByRole('button', { name: 'Split road' }).click()
    await expect(editor.locator('.editor-context-dock')).toContainText('Draw between two points on the main road.')
    await expect(editor.locator('.status-pill:not(.editor-issue)')).toHaveCSS('white-space', 'normal')
    await assertResponsiveEditorControls(page, 'split')
    await testInfo.attach('split-tool', { body: await page.screenshot(), contentType: 'image/png' })
    await editor.locator('summary.editor-toolbox-summary').click()
    await editor.getByRole('button', { name: 'Paint terrain' }).click()
    await expect(editor.locator('.editor-context-dock')).toHaveAttribute('data-layout', 'two-row')
    await assertResponsiveEditorControls(page, 'terrain')

    await editor.getByRole('button', { name: 'Editor menu' }).click()
    if (width === 390) {
      const menu = page.locator('.editor-menu-modal')
      for (const action of ['menu-save', 'menu-rename', 'menu-share', 'menu-save-as', 'menu-race', 'editor-home', 'close-dialog']) {
        const lens = menu.locator(`[data-action="${action}"] > lg-panel .lg-surface__glass`)
        await expect(lens).toHaveCSS('filter', /url\(/)
        await expect(lens).not.toHaveCSS('display', 'none')
      }
      await expect(menu.locator('.editor-menu-select-surface > lg-panel .lg-surface__glass').first()).toHaveCSS('filter', /url\(/)
      await menu.locator('[data-action="menu-share"]').click()
      const share = page.locator('.track-share-modal')
      await expect(share).toBeVisible()
      for (const action of ['share-nearby', 'share-export', 'close-dialog']) {
        await expect(share.locator(`[data-action="${action}"] > lg-panel .lg-surface__glass`)).toHaveCSS('filter', /url\(/)
      }
      await share.getByRole('button', { name: 'Back', exact: true }).click()
      await expect(share).toHaveCount(0)
      await expect(menu).toBeVisible()
    }
    await page.getByRole('combobox', { name: 'Environment' }).selectOption('cityscape')
    await page.locator('.editor-menu-modal').getByRole('button', { name: 'Back', exact: true }).click()
    await editor.locator('summary.editor-toolbox-summary').click()
    await editor.getByRole('button', { name: 'Scenery', exact: true }).click()
    await expect(editor.locator('.editor-context-dock')).toHaveAttribute('data-layout', 'two-row')
    await assertResponsiveEditorControls(page, 'cityscape scenery')
  }
  const readTrack = async () => (await readSavedTracks(page)).find(track => track.id === 'editor-qa')
  const readDraft = () => page.evaluate(() => window.__trackForgeQa.snapshot().editor)
  await test.step('Place, drag, save, reopen and race a themed track', async () => {
    await page.locator('[data-scenery-kind="city-bus-stop"]').click()
    const variation = number => page.locator(`[data-action="scenery-variant-${number}"]`)
    await expect(variation('random')).toHaveAttribute('aria-pressed', 'true')
    await variation(2).tap()
    await expect(variation(2)).toHaveAttribute('aria-pressed', 'true')
    await testInfo.attach('scenery-brush', { body: await page.screenshot(), contentType: 'image/png' })
    const viewport = await page.locator('#game-container canvas').boundingBox()
    expect(viewport).not.toBeNull()
    const camera = await page.evaluate(() => window.__trackForgeQa.snapshot().camera)
    const a = contact(1, Math.round(viewport.x + viewport.width * .5), Math.round(viewport.y + viewport.height * .54))
    const b = contact(1, a.x + 46, a.y - 31)
    const pointer = await context.newCDPSession(page)
    try {
      await touch(pointer, 'touchStart', [a])
      await releaseTouches(pointer)
      await expect.poll(async () => (await readDraft()).scenery).toHaveLength(1)
      const [placed] = (await readDraft()).scenery
      expect(placed).toMatchObject({ kind: 'city-bus-stop', variant: 2 })
      await touch(pointer, 'touchStart', [a])
      await releaseTouches(pointer)
      const inspector = page.locator('.scenery-control')
      await expect(inspector).toHaveCSS('backdrop-filter', /url\(/)
      await expect(inspector.getByRole('button', { name: 'Flip horizontally' })).toHaveCount(0)
      await expect(variation(2)).toHaveAttribute('aria-pressed', 'true')
      await variation(4).tap()
      await inspector.locator('[data-action="scenery-rotation"]').fill('180')
      await expect.poll(async () => (await readDraft()).scenery[0]).toMatchObject({ variant: 4, rotation: 180 })
      await inspector.getByRole('group', { name: 'Shelter opening direction' }).getByRole('button', { name: 'Face west' }).tap()
      await expect(variation(4).locator('[data-frame="city-bus-stop-4"]')).toHaveCSS('rotate', '270deg')
      await assertClearEditorControls(page, 'bus stop inspector')
      await testInfo.attach('scenery-inspector', { body: await page.screenshot(), contentType: 'image/png' })
      await inspector.locator('[data-action="close-scenery-control"]').tap()
      await expect(variation(2)).toHaveAttribute('aria-pressed', 'true')
      await touch(pointer, 'touchStart', [a])
      await touch(pointer, 'touchMove', [b])
      await releaseTouches(pointer)
      await expect.poll(async () => (await readDraft()).scenery[0]?.x).not.toBe(placed.x)
      const moved = (await readDraft()).scenery
      expect(moved).toHaveLength(1)
      expect(moved[0]).toMatchObject({ variant: 4, rotation: 180, facing: 'west' })
      expect(moved[0].x - placed.x).toBeCloseTo((b.x - a.x) / camera.zoom, 1)
      expect(moved[0].y - placed.y).toBeCloseTo((b.y - a.y) / camera.zoom, 1)

      await page.locator('[data-scenery-kind="city-house"]').tap()
      const houseX = a.x - 88
      const houseY = a.y - 70
      await page.touchscreen.tap(houseX, houseY)
      await expect.poll(async () => (await readDraft()).scenery).toHaveLength(2)
      await page.touchscreen.tap(houseX, houseY)
      const pin = inspector.getByRole('button', { name: /Pin current variation/ })
      const selected = await pin.getAttribute('data-action')
      await pin.tap()
      await inspector.getByRole('button', { name: 'Face east' }).tap()
      await assertClearEditorControls(page, 'house facing')
      await inspector.getByRole('button', { name: 'Copy scenery' }).tap()
      await page.touchscreen.tap(houseX, houseY + 128)
      await page.getByRole('button', { name: 'Done', exact: true }).tap()
      const finished = (await readDraft()).scenery
      const pinned = { kind: 'city-house', facing: 'east', variant: Number(selected.split('-').at(-1)) }
      expect(finished).toMatchObject([moved[0], pinned, pinned])
      expect(finished[1].y).not.toBe(finished[2].y)

      // All in-editor changes must remain drafts until this explicit save.
      expect((await readTrack()).scenery).toEqual([])
      await page.getByRole('button', { name: 'Save track', exact: true }).click()
      await expect.poll(async () => (await readTrack()).scenery).toEqual(finished)

      await page.reload()
      await enterTrackForge(page)
      await openTrackCreator(page)
      await page.getByRole('button', { name: `Edit ${EDITOR_FIXTURE_NAME}`, exact: true }).click()
      await expect.poll(async () => (await readTrack()).environmentId).toBe('cityscape')
      await expect.poll(async () => (await readDraft()).scenery).toEqual(finished)
      await page.getByRole('button', { name: 'Race', exact: true }).click()
      const track = page.getByRole('button', { name: `Race ${EDITOR_FIXTURE_NAME}`, exact: true })
      // Biome identity is now a compact dot; map previews must remain transparent.
      await expect(track.locator('svg.track-preview')).toHaveAttribute('data-environment', 'cityscape')
      await expect(track.locator('svg.track-preview')).not.toHaveAttribute('style', /background-color/)
      await expect(track.locator('..').locator('.track-environment-dot')).toHaveAttribute('data-environment', 'cityscape')
      await track.click()
      await selectRaceLighting(page, 'night')
      await expect(page.locator('.race-flyover')).toHaveAttribute('data-lighting', 'night')
      await page.getByRole('button', { name: 'Start Race', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Brake', exact: true })).toBeVisible()
      await expect.poll(() => page.evaluate(() => window.__trackForgeQa?.snapshot().race?.lighting)).toBe('night')
      expect(errors).toEqual([])
    } finally {
      await pointer.detach()
    }
  })
})
