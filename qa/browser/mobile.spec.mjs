import { expect, test } from '@playwright/test'
import { enterTrackForge, openTrackCreator } from '../enter-game.mjs'
import { advanceCountdown } from './advance-countdown.mjs'
import { EDITOR_FIXTURE_NAME, seedEditorFixture } from './editor-fixture.mjs'
import { contact, releaseTouches, touch } from './touch.mjs'

async function telemetry(page) {
  return page.evaluate(() => {
    const qa = window.__trackForgeQa
    if (!qa) throw new Error('Dev-only QA telemetry unavailable; open ?qa')
    return qa.snapshot()
  })
}

async function launch(page) {
  await seedEditorFixture(page)
  await page.goto('/?qa')
  await enterTrackForge(page)
  await expect(page.locator('[data-screen="home"]')).toBeVisible()
  await expect.poll(async () => (await telemetry(page)).mode).toBe('home')
}

async function enterEditor(page) {
  await openTrackCreator(page)
  await page.getByRole('button', { name: `Edit ${EDITOR_FIXTURE_NAME}`, exact: true }).click()
  await expect(page.locator('[data-screen="editor"]')).toBeVisible()
  await expect.poll(async () => (await telemetry(page)).camera).not.toBeNull()
}

async function enterRace(page, { fastCountdown = false } = {}) {
  await page.getByRole('button', { name: 'Race', exact: true }).click()
  await page.getByRole('button', { name: `Race ${EDITOR_FIXTURE_NAME}`, exact: true }).click()
  await page.getByRole('button', { name: 'Start Race' }).click()
  await expect(page.locator('[data-screen="race"]')).toBeVisible()
  if (fastCountdown) await advanceCountdown(page)
  await expect.poll(async () => (await telemetry(page)).race?.phase, {
    timeout: 12_000,
  }).toBe('running')
}

test('two-finger editing pinch pans and zooms without leaving road edits', async ({ page, context }) => {
  await launch(page)
  await enterEditor(page)
  const tools = page.locator('.editor-toolbox-drawer')
  const view = page.locator('.editor-view-drawer')
  await tools.locator('summary').click()
  await expect(tools).toHaveAttribute('open', '')
  await expect(tools.locator('.editor-toolbox-items')).toHaveCSS('border-top-left-radius', '18px')
  await view.locator('summary').click()
  await expect(tools).not.toHaveAttribute('open', '')
  await expect(view).toHaveAttribute('open', '')
  await expect(view.locator('.editor-view-items')).toHaveCSS('border-top-left-radius', '18px')
  await expect(page.locator('.editor-screen lg-panel')).toHaveCount(0)
  await view.locator('summary').click()
  await expect(view).not.toHaveAttribute('open', '')
  const canvas = page.locator('#game-container canvas')
  const bounds = await canvas.boundingBox()
  expect(bounds).not.toBeNull()
  const { x, y, width, height } = bounds
  const midY = y + height * 0.48
  const first = contact(1, x + width * 0.40, midY)
  const second = contact(2, x + width * 0.60, midY)
  const before = await telemetry(page)
  const cdp = await context.newCDPSession(page)
  try {
    await touch(cdp, 'touchStart', [first, second])
    await touch(cdp, 'touchMove', [
      contact(1, first.x - 40, midY),
      contact(2, second.x + 40, midY),
    ])
    await page.waitForTimeout(120)
    await releaseTouches(cdp)

    const zoomed = await telemetry(page)
    expect(zoomed.camera.zoom).toBeGreaterThan(before.camera.zoom + 0.05)
    expect(zoomed.editor.points).toBe(before.editor.points)
    expect(zoomed.editor.history).toBe(before.editor.history)
    expect(zoomed.editor.gestureActive).toBe(false)

    const panStart = [contact(3, x + width * 0.40, midY), contact(4, x + width * 0.60, midY)]
    await touch(cdp, 'touchStart', panStart)
    await touch(cdp, 'touchMove', panStart.map(p => contact(p.id, p.x + 46, p.y + 18)))
    await page.waitForTimeout(120)
    await releaseTouches(cdp)
    const panned = await telemetry(page)
    expect(Math.abs(panned.camera.x - zoomed.camera.x)).toBeGreaterThan(8)
    expect(panned.editor.points).toBe(before.editor.points)
  } finally {
    await releaseTouches(cdp).catch(() => {})
    await cdp.detach()
  }
})

// One real CDP multitouch path checks browser hit-testing and pointer capture.
// Side/order/regrab permutations are exercised by raceCanvasSteering.test.ts.
test('arcade advances with minimap hit testing and simultaneous steering/braking', async ({ page, context }, testInfo) => {
  // The measured full journey takes 34.3s; keep its existing total budget.
  test.setTimeout(45_000)
  await test.step("Race advancement and minimap", async () => {
    const browserErrors = []
    page.on('pageerror', error => browserErrors.push(error.message))
    await launch(page)
    // This test exercises live driving and native touch, not countdown timing.
    // Use the existing deterministic countdown advance to preserve the touch budget.
    await enterRace(page, { fastCountdown: true })
    const originalViewport = page.viewportSize()
    const minimap = page.locator('.race-minimap')
    for (const [width, height] of [[360, 780], [780, 360]]) {
      await page.setViewportSize({ width, height })
      await expect(minimap).toBeVisible()
      const mapBounds = await minimap.boundingBox()
      const brakeBounds = await page.getByRole('button', { name: 'Brake', exact: true }).boundingBox()
      expect(mapBounds).not.toBeNull()
      expect(brakeBounds).not.toBeNull()
      expect(mapBounds.x).toBeGreaterThanOrEqual(0)
      expect(mapBounds.y).toBeGreaterThanOrEqual(0)
      expect(mapBounds.x + mapBounds.width).toBeLessThanOrEqual(width)
      expect(mapBounds.y + mapBounds.height).toBeLessThanOrEqual(height)
      const overlap = mapBounds.x < brakeBounds.x + brakeBounds.width &&
        mapBounds.x + mapBounds.width > brakeBounds.x && mapBounds.y < brakeBounds.y + brakeBounds.height &&
        mapBounds.y + mapBounds.height > brakeBounds.y
      expect(overlap).toBe(false)
      const passesTouches = await minimap.evaluate(el => {
        const rect = el.getBoundingClientRect()
        return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.matches('#game-container canvas')
      })
      expect(passesTouches).toBe(true)
      await testInfo.attach(`minimap-${width}x${height}`, { body: await page.screenshot(), contentType: 'image/png' })
    }
    await expect.poll(async () => (await telemetry(page)).race.elapsed, { timeout: 10_000 }).toBeGreaterThan(0.5)
    const state = await telemetry(page)
    expect(state.race.elapsed).toBeGreaterThan(0.5)
    expect(state.race.player.speed).toBeGreaterThan(0)
    expect(Number.isFinite(state.race.player.x)).toBe(true)
    expect(Number.isFinite(state.race.player.y)).toBe(true)
    expect(browserErrors).toEqual([])
    // Frame pacing is collected by the opt-in race-performance benchmark,
    // not by the mandatory functional smoke test.
    const metrics = {
      elapsedSeconds: state.race.elapsed,
      currentSpeed: state.race.player.speed,
      currentSurface: state.race.player.surface,
    }
    await testInfo.attach('gameplay-metrics.json', {
      body: JSON.stringify(metrics, null, 2),
      contentType: 'application/json',
    })
    if (!originalViewport) throw new Error('Mobile viewport unavailable')
    await page.setViewportSize(originalViewport)
  })
  await test.step("Native concurrent touch", async () => {
    const wheel = page.locator('[data-race-steering]')
    await expect(wheel).toBeVisible()
    await expect(wheel.locator('.steering-wheel-dot')).toBeVisible()
    const canvas = await page.locator('#game-container canvas').boundingBox()
    const brake = await page.getByRole('button', { name: 'Brake', exact: true }).boundingBox()
    expect(canvas).not.toBeNull()
    expect(brake).not.toBeNull()
    const wheelBounds = await wheel.boundingBox()
    const hint = await page.locator('.touch-steer-hint').boundingBox()
    expect(wheelBounds).not.toBeNull()
    expect(hint).not.toBeNull()
    expect(wheelBounds.width).toBeGreaterThanOrEqual(120)
    expect(wheelBounds.height).toBeCloseTo(wheelBounds.width)
    expect(wheelBounds.x).toBeGreaterThanOrEqual(canvas.x)
    expect(wheelBounds.x + wheelBounds.width).toBeLessThanOrEqual(canvas.x + canvas.width)
    expect(wheelBounds.y + wheelBounds.height + 32).toBeLessThan(hint.y)
    await expect(wheel).toHaveCSS('pointer-events', 'none')
    const y = wheelBounds.y + wheelBounds.height / 2
    const first = contact(1, wheelBounds.x + wheelBounds.width / 2, y)
    const normalTravel = 88
    expect(first.x - normalTravel).toBeGreaterThanOrEqual(canvas.x + 12)
    let steering = contact(1, first.x + normalTravel, y)
    const pedal = contact(2, brake.x + brake.width / 2, brake.y + brake.height / 2)
    const cdp = await context.newCDPSession(page)
    try {
      await touch(cdp, 'touchStart', [pedal])
      await expect.poll(async () => (await telemetry(page)).controls.braking).toBe(true)
      await touch(cdp, 'touchStart', [first])
      await touch(cdp, 'touchMove', [steering])
      await expect.poll(async () => (await telemetry(page)).controls).toMatchObject({ braking: true })
      await expect.poll(async () => (await telemetry(page)).controls.steering).toBe(1)
      await expect.poll(async () => Number(await wheel.getAttribute('aria-valuenow'))).toBeGreaterThan(0.5)
      steering = contact(1, first.x - normalTravel, y)
      await touch(cdp, 'touchMove', [steering])
      await expect.poll(async () => (await telemetry(page)).controls.steering).toBe(-1)
      expect((await telemetry(page)).controls.braking).toBe(true)

      // Slide the brake finger into the playfield, then lift it and reverse
      // the still-held steering finger from the same drag.
      const offPedal = contact(pedal.id, pedal.x, canvas.y + canvas.height * 0.52)
      await touch(cdp, 'touchMove', [offPedal])
      expect((await telemetry(page)).controls.braking).toBe(true)
      expect((await telemetry(page)).controls.steering).toBeLessThan(-0.5)
      await touch(cdp, 'touchEnd', [offPedal])
      await expect.poll(async () => (await telemetry(page)).controls.braking).toBe(false)
      expect((await telemetry(page)).controls.steering).toBeLessThan(-0.5)
      steering = contact(1, first.x + 80, y)
      await touch(cdp, 'touchMove', [steering])
      await expect.poll(async () => (await telemetry(page)).controls.steering).toBeGreaterThan(0.5)
      await touch(cdp, 'touchStart', [pedal])
      await expect.poll(async () => (await telemetry(page)).controls.braking).toBe(true)

      // Lift steering, then regrab while Brake remains down.
      await touch(cdp, 'touchEnd', [steering])
      await expect.poll(async () => (await telemetry(page)).controls.steering).toBe(0)
      await expect(wheel).toHaveAttribute('aria-valuenow', '0.00')
      expect((await telemetry(page)).controls.braking).toBe(true)
      const regrab = contact(3, first.x + 10, y)
      await touch(cdp, 'touchStart', [regrab])
      await touch(cdp, 'touchMove', [contact(3, regrab.x + 80, y)])
      await expect.poll(async () => (await telemetry(page)).controls.steering).toBeGreaterThan(0.5)
      expect((await telemetry(page)).controls.braking).toBe(true)
      await releaseTouches(cdp)
      await expect.poll(async () => (await telemetry(page)).controls).toMatchObject({ steering: 0, braking: false })
    } finally {
      await releaseTouches(cdp).catch(() => {})
      await cdp.detach()
    }
  })
})


test('taller button steering fits manual pedals on narrow and landscape screens', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('trackforge-steering-layout', 'buttons')
    localStorage.setItem('trackforge-control-size', 'large')
    localStorage.setItem('trackforge-pedal-mode', 'manual')
  })
  await launch(page)
  await enterRace(page, { fastCountdown: true })
  const left = page.getByRole('button', { name: 'Steer left', exact: true })
  const right = page.getByRole('button', { name: 'Steer right', exact: true })
  const brake = page.getByRole('button', { name: 'Brake', exact: true })
  const throttle = page.locator('[data-action="throttle"]')
  for (const [width, height, oldSize] of [[320, 680, 60], [390, 844, 60], [780, 360, 72]]) {
    await page.setViewportSize({ width, height })
    for (const control of [left, right]) {
      await expect(control).toBeVisible()
      await expect(control).toHaveCSS('height', `${oldSize * 2}px`)
      const bounds = await control.boundingBox()
      expect(bounds.width).toBeGreaterThan(oldSize)
      expect(bounds.y).toBeGreaterThanOrEqual(0)
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(height)
      // The newly enlarged upper half must be an actual touch target.
      expect(await control.evaluate(el => {
        const rect = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 4))
      })).toBe(true)
    }
    const rightBounds = await right.boundingBox()
    for (const pedal of [brake, throttle]) {
      await expect(pedal).toBeVisible()
      const bounds = await pedal.boundingBox()
      expect(bounds.x).toBeGreaterThanOrEqual(rightBounds.x + rightBounds.width)
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + .5)
      expect(bounds.width).toBeGreaterThanOrEqual(44)
    }
  }
})

test('a custom control stays clear of the minimap after resuming', async ({ page }) => {
  // Keep actual browser drag and resume geometry; the saved-layout reload is covered
  // by the touchLayoutEditor component test using the real preferences repository.
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 844, height: 390 })
  await page.goto('/?qa')
  await enterTrackForge(page)
  const action = name => page.locator(`[data-action="${name}"]`)
  const start = async () => {
    await page.getByRole('dialog', { name: 'Race setup' }).locator('[data-action="setup-start"]').tap()
    await expect(page.locator('.race-screen')).toBeVisible()
    await advanceCountdown(page)
    await expect(page.locator('.race-minimap')).toBeVisible()
  }
  await page.getByRole('button', { name: 'Race', exact: true }).tap()
  await page.getByRole('button', { name: 'Race Harbor Grid', exact: true }).tap()
  await start()
  await action('pause').click()
  await action('race-options').click()
  await action('options-tab-controls').click()
  await action('controlSize-custom').click()
  const preview = page.locator('.touch-layout-preview[data-positioned]')
  const recover = preview.locator('[data-action="position-recover"]')
  const zone = await preview.locator('.touch-layout-minimap').boundingBox()
  const before = await recover.boundingBox()
  const center = box => contact(1, box.x + box.width / 2, box.y + box.height / 2)
  const session = await page.context().newCDPSession(page)
  try {
    await touch(session, 'touchStart', [center(before)])
    await touch(session, 'touchMove', [center(zone)])
    await releaseTouches(session)
  } finally {
    await session.detach()
  }
  expect(await recover.boundingBox()).not.toEqual(before)
  await action('touch-control-size').fill('160')
  const saved = await recover.boundingBox()
  expect(saved.width).toBeCloseTo(before.width * 1.6, 1)
  const clearance = (map, control) => Math.max(
    map.x - control.x - control.width, control.x - map.x - map.width,
    map.y - control.y - control.height, control.y - map.y - map.height,
  )
  expect(clearance(zone, saved)).toBeGreaterThanOrEqual(4)
  const verify = async () => {
    const button = page.locator('.race-controls[data-positioned] [data-action="recover"]')
    // Positions are stored as fractions rounded to four decimals.
    await expect.poll(() => button.boundingBox()).toEqual({
      ...saved, x: expect.closeTo(saved.x, 0), y: expect.closeTo(saved.y, 0),
    })
    const map = await page.locator('.race-minimap').boundingBox()
    expect(clearance(map, await button.boundingBox())).toBeGreaterThanOrEqual(4)
  }
  await action('save-touch-layout').click()
  await expect(action('controlSize-custom')).toHaveAttribute('aria-pressed', 'true')
  await action('options-done').click()
  await action('resume-race').click()
  await verify()

  // Exercise the same layout observer as a new split row, without waiting for a lap.
  const controls = page.locator('.race-controls[data-positioned]')
  const bounds = () => controls.locator('[data-race-steering], button:visible').evaluateAll(nodes =>
    nodes.map(node => node.getBoundingClientRect().toJSON()))
  const initial = await bounds()
  await page.setViewportSize({ width: 844, height: 410 })
  await expect.poll(bounds).not.toEqual(initial)
  await page.setViewportSize({ width: 844, height: 390 })
  await expect.poll(bounds).toEqual(initial)
})
