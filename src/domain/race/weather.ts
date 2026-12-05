/** Race weather is independent of lighting and does not affect physics in v1. */
export interface WeatherDefinition {
  readonly label: string
  readonly precipitation: 'none' | 'rain' | 'snow'
  /** Normalized visual intensity, 0..1. */
  readonly precipitationIntensity: number
  readonly roadWetness: number
  readonly lightning: boolean
}

export const WEATHER_IDS = ['clear', 'thunderstorm'] as const
export type WeatherId = (typeof WEATHER_IDS)[number]
export const DEFAULT_WEATHER: WeatherId = 'clear'

export const WEATHER_DEFINITIONS: Readonly<Record<WeatherId, WeatherDefinition>> = {
  clear: { label: 'Clear', precipitation: 'none', precipitationIntensity: 0, roadWetness: 0, lightning: false },
  thunderstorm: { label: 'Thunderstorm', precipitation: 'rain', precipitationIntensity: 1, roadWetness: .85, lightning: true },
}

export function isWeatherId(value: unknown): value is WeatherId {
  return WEATHER_IDS.some(id => id === value)
}

export function weatherDefinition(weather: WeatherId = DEFAULT_WEATHER): WeatherDefinition {
  return WEATHER_DEFINITIONS[weather]
}

export function nextWeather(weather: WeatherId): WeatherId {
  return WEATHER_IDS[(WEATHER_IDS.indexOf(weather) + 1) % WEATHER_IDS.length] ?? DEFAULT_WEATHER
}
