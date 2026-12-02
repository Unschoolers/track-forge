import { expect, test } from '@playwright/test'
import { enterTrackForge } from '../enter-game.mjs'

test('resumes an unfinished Arcade Cup round after closing the game', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/?qa')
  await enterTrackForge(page)
  await page.getByRole('button', { name: 'Cup', exact: true }).click()
  await page.locator('[data-action="cup-select-classic"]').click()
  await page.getByRole('button', { name: 'Start Cup', exact: true }).click()
  await expect(page.locator('[data-race-lap]')).toHaveText('1/1')
  await page.reload()
  await enterTrackForge(page)
  await expect(page.getByText('Next Cup round: Harbor Grid')).toBeVisible()
  await page.getByRole('button', { name: 'Cup', exact: true }).click()
  await page.getByRole('button', { name: 'Resume Cup', exact: true }).click()
  await expect(page.locator('[data-race-countdown]')).toBeVisible()
  const state = await page.evaluate(() => window.__trackForgeQa.snapshot().race)
  expect(state.setup).toMatchObject({ mode: 'normal', laps: 1 })
})

test('loads the curated Cup and introduces the first round on the grid', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/?qa')
  await enterTrackForge(page)
  await page.getByRole('button', { name: 'Cup', exact: true }).click()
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
  }))
  expect(layout.width).toBeLessThanOrEqual(layout.viewport * .85 + 1)
  expect(layout.textFits).toBe(true)
  expect(layout.focusSize).toBeLessThan(20)
  expect(layout.countdownSize).toBeGreaterThan(48)
  await expect(page.locator('.cup-round-intro')).toBeHidden({ timeout: 12_000 })
})

test('restores and completes a scored Cup after a reload', async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('trackforge-cup-v1')) return
    localStorage.setItem('trackforge-cup-v1', JSON.stringify({
      version: 2, bestPlacement: null, checkpoint: {
        car: 'blue', difficulty: 'normal', index: 3,
        trackIds: ['official-harbor-grid', 'official-canyon-run', 'official-playroom-clover', 'official-greenway'],
        rounds: Array.from({ length: 4 }, () => [
          { id: 'player', label: 'You', points: 10 },
          { id: 'ai-1', label: 'Red', points: 6 },
        ]),
      },
    }))
  })
  await page.goto('/?qa')
  await enterTrackForge(page)
  await page.getByRole('button', { name: 'Cup', exact: true }).click()
  await page.getByRole('button', { name: 'Resume Cup', exact: true }).click()
  const final = page.getByRole('dialog', { name: 'CUP STANDINGS' })
  await expect(final.locator('.cup-final-standings .player')).toContainText('1. Mobile QA')
  await expect(final.locator('.cup-final-standings .player')).toContainText('40 points')
  await final.getByRole('button', { name: 'Finish Cup' }).click()
  await expect(page.getByText('Best Cup placement: 1')).toBeVisible()
  await page.reload()
  await enterTrackForge(page)
  await page.getByRole('button', { name: 'Cup', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Resume Cup', exact: true })).toHaveCount(0)
  await expect(page.getByText('Best Cup placement: 1')).toBeVisible()
})

test('scrolls championship and weekly content in a short mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 400 })
  await page.clock.setFixedTime(new Date('2026-12-02T12:00:00Z'))
  await page.goto('/?qa')
  await enterTrackForge(page)
  await page.getByRole('button', { name: 'Cup', exact: true }).click()
  const body = page.locator('.cup-modal .modal-body')
  const hubLeaders = body.locator('[data-action="cup-select-leaderboard"]')
  await expect(hubLeaders).toBeAttached()
  await expect(body).toHaveCSS('touch-action', 'pan-y')
  await expect.poll(() => body.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
  await body.hover()
  await page.mouse.wheel(0, 1200)
  await expect.poll(() => body.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  await expect(hubLeaders).toBeInViewport()
  await body.locator('[data-action="cup-select-weekly"]').click()
  const start = page.locator('[data-action="start-weekly-cup"]')
  await expect(start).toBeInViewport()
  await expect.poll(() => body.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
  await body.hover()
  await page.mouse.wheel(0, 1200)
  await expect.poll(() => body.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  await expect(body.locator('[data-action="cup-select-leaderboard"]')).toBeInViewport()
  await expect(start).toBeInViewport()
})
