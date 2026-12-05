/** Race weather is independent of lighting and does not affect physics in v1. */
export type SurfaceWeathering = 'none' | 'wet' | 'snow'

export interface WeatherDefinition {
  readonly label: string
  readonly precipitation: 'none' | 'rain' | 'snow'
  /** Normalized visual intensity, 0..1. */
  readonly precipitationIntensity: number
  readonly roadWetness: number
  readonly surfaceWeathering: SurfaceWeathering
  readonly lightning: boolean
}

export const WEATHER_IDS = ['clear', 'thunderstorm', 'snowstorm'] as const
export type WeatherId = (typeof WEATHER_IDS)[number]
export const DEFAULT_WEATHER: WeatherId = 'clear'

export const WEATHER_DEFINITIONS: Readonly<Record<WeatherId, WeatherDefinition>> = {
  clear: { label: 'Clear', precipitation: 'none', precipitationIntensity: 0, roadWetness: 0, surfaceWeathering: 'none', lightning: false },
  thunderstorm: { label: 'Thunderstorm', precipitation: 'rain', precipitationIntensity: 1, roadWetness: .85, surfaceWeathering: 'wet', lightning: true },
  snowstorm: { label: 'Snowstorm', precipitation: 'snow', precipitationIntensity: 1, roadWetness: 0, surfaceWeathering: 'snow', lightning: false },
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
