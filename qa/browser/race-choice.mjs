import { expect } from '@playwright/test'

// Exercise the real cycling controls, never directly mutate application state.
async function selectCycle(control, attribute, target, max) {
  await expect(control).toBeVisible()
  for (let index = 0; index < max; index++) {
    if (await control.getAttribute(attribute) === String(target)) return
    await control.click()
  }
  await expect(control).toHaveAttribute(attribute, String(target))
}
export function selectRaceMode(page, mode) {
  return selectCycle(page.locator('[data-action="mode-cycle"]'), 'data-race-mode', mode, 4)
}
export async function selectRaceLaps(page, laps) {
  const value = page.locator('[data-race-laps]')
  await expect(value).toBeVisible()
  for (let i = 0; i < 10; i++) {
    const current = Number(await value.getAttribute('data-race-laps'))
    if (current === laps) return
    await page.locator(current < laps ? '[data-action="laps-increase"]' : '[data-action="laps-decrease"]').click()
  }
  await expect(value).toHaveAttribute('data-race-laps', String(laps))
}
