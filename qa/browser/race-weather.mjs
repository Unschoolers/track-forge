import { expect } from '@playwright/test'
import { WEATHER_IDS } from '../../src/domain/race/weather.ts'

export async function selectRaceWeather(setup, weather) {
  const toggle = setup.locator('[data-action="weather-toggle"]')
  await expect(toggle).toBeVisible()
  for (const _mode of WEATHER_IDS) {
    if (await toggle.getAttribute('data-weather') === weather) break
    await toggle.click()
  }
  await expect(toggle).toHaveAttribute('data-weather', weather)
}
