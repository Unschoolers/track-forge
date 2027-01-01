import type { LightingMode } from '@/domain/model'
import type { WeatherId } from '@/domain/race/weather'
import { createUiSurface, element } from '@/ui/dom'
import { createLightingToggle, updateLightingToggle } from './lightingToggle'
import { createWeatherToggle, updateWeatherToggle } from './weatherToggle'

interface WeatherControl {
  readonly value: WeatherId
  readonly select: (value: WeatherId) => void
}

/** Race and Drift share the exact condition controls, not their launch policy. */
export function createPreparationConditions(lighting: LightingMode, selectLighting: (value: LightingMode) => void,
  weather?: WeatherControl) {
  const lightingSection = createUiSurface('section', 'setup-section setup-lighting-section', 'artwork')
  lightingSection.append(element('h3', 'setup-label', weather ? 'Lighting & Weather' : 'Lighting'))
  const lightingToggle = createLightingToggle(lighting, selectLighting)
  const weatherToggle = weather ? createWeatherToggle(weather.value, weather.select) : undefined
  const lightingRow = element('div', 'setup-lighting-weather-row')
  lightingRow.append(lightingToggle)
  if (weatherToggle) lightingRow.append(weatherToggle)
  lightingSection.append(lightingRow)
  return {
    lightingSection, lightingToggle, weatherToggle,
    update(nextLighting: LightingMode, nextWeather?: WeatherId) {
      updateLightingToggle(lightingToggle, nextLighting)
      if (weatherToggle && nextWeather) updateWeatherToggle(weatherToggle, nextWeather)
    },
  }
}
