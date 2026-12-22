import { expect, test } from '@playwright/test'
import { enterTrackForge } from '../enter-game.mjs'
import { advanceCountdown } from './advance-countdown.mjs'

// Cup navigation, CSS layout and countdown state do not require high-DPI rasterization.
test.use({ deviceScaleFactor: 1 })

test('championship scrolls and curated Cup starts on its first grid', async ({ page }) => {
  await test.step("Weekly and championship scrolling", async () => {
    await page.setViewportSize({ width: 320, height: 400 })
    await page.clock.setFixedTime(new Date('2026-12-02T12:00:00Z'))
    await page.goto('/?qa')
    await enterTrackForge(page)
    await page.getByRole('button', { name: 'Cup', exact: true }).click()
    await page.locator('[data-action="arcade-cup"]').click()
    const body = page.locator('.cup-modal .modal-body')
    const hubLeaders = body.locator('[data-action="cup-select-leaderboard"]')
    await expect(hubLeaders).toBeAttached()
    await expect(body).toHaveCSS('touch-action', 'pan-y')
    await expect.poll(() => body.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
    await body.hover()
    await page.mouse.wheel(0, 1200)
    await expect.poll(() => body.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    await expect(body.locator('[data-action="cup-select-curated"]')).toBeInViewport()
    await hubLeaders.scrollIntoViewIfNeeded()
    await expect(hubLeaders).toBeInViewport()
    await body.locator('[data-action="cup-select-weekly"]').click()
    const start = page.locator('[data-action="prepare-weekly-cup"]')
    await expect(start).toBeInViewport()
    await expect.poll(() => body.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
    await body.hover()
    await page.mouse.wheel(0, 1200)
    await expect.poll(() => body.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    await expect(body.locator('[data-action="cup-select-leaderboard"]')).toBeInViewport()
    await expect(start).toBeInViewport()
    await page.locator('.cup-modal').getByRole('button', { name: 'Back', exact: true }).click()
  })
  await test.step("Curated first round", async () => {
    await page.setViewportSize({ width: 320, height: 568 })
    await page.locator('[data-action="cup-select-curated"]').click()
    const curated = page.getByRole('button', { name: 'Start Cup', exact: true })
    await expect(curated).toHaveAttribute('data-liquid-glass', '')
    await expect(curated).toHaveCSS('border-top-left-radius', '18px')
    await expect(curated.locator('lg-panel .lg-surface__glass')).toHaveCSS('filter', /url\(/)
    // A native highlight may use an ancestor or a dynamically inserted optical
    // descendant. The entire hit-test chain must inherit the transparent color.
    const highlightColors = await curated.evaluate(button => {
      const nodes = [button, ...button.querySelectorAll('*')]
      for (let parent = button.parentElement; parent; parent = parent.parentElement) nodes.push(parent)
      return [...new Set(nodes.map(node => getComputedStyle(node).getPropertyValue('-webkit-tap-highlight-color')))]
    })
    expect(highlightColors).toEqual(['rgba(0, 0, 0, 0)'])
    const lineup = page.getByRole('list', { name: 'Cup track order' })
    await expect(lineup.getByRole('listitem')).toHaveCount(3)
    await expect(lineup.getByRole('listitem').last()).toContainText('Quarry Sprint')
    await curated.click()
    await expect(page.locator('.cup-round-intro')).toContainText('Playroom Clover')
    await expect(page.locator('.cup-round-intro')).toContainText('ROUND 1/3')
    await expect(page.locator('.cup-round-intro')).toBeVisible()
    const layout = await page.locator('.cup-round-intro').evaluate(intro => ({
      width: intro.getBoundingClientRect().width, viewport: window.innerWidth,
      textFits: intro.scrollWidth <= intro.clientWidth + 1,
      focusSize: parseFloat(getComputedStyle(intro.querySelector('span:last-child')).fontSize),
      countdownSize: parseFloat(getComputedStyle(document.querySelector('.countdown-value')).fontSize),
      carClearance: window.innerHeight * 2 / 3 - intro.parentElement.getBoundingClientRect().bottom,
    }))
    expect(layout.width).toBeLessThanOrEqual(layout.viewport * .85 + 1)
    expect(layout.textFits).toBe(true)
    expect(layout.focusSize).toBeLessThan(20)
    expect(layout.countdownSize).toBeGreaterThan(48)
    // Leave room for the top half of the enlarged player car on the grid.
    expect(layout.carClearance).toBeGreaterThan(48)
    // Intro layout has been rendered and measured; its dismissal follows the
    // race phase, not wall-clock countdown timing (covered by production smoke).
    await advanceCountdown(page)
    await expect(page.locator('.cup-round-intro')).toBeHidden({ timeout: 12_000 })
  })
})

